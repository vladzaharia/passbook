import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { editSessionAuthority } from '../../../../test/helpers/triggers.ts';
import { all, first, run } from '../../platform/db.ts';
import { createDetachedContext, type ServiceContext } from '../../platform/service-context.ts';
import { h, setup, teardown } from '../api-keys/test-kit.ts';
import { DAY, linkInvitation, platformAdmin, seed } from './access-requests-test-fixtures.ts';

const URL = '/api/v1/platform/access-requests';
let ctx: ServiceContext;
let headers: Record<string, string>;
let n = 0;
const addr = () => `person${++n}@routes.example`;

beforeEach(async () => {
  await setup();
  ctx = createDetachedContext(h.env, { clock: h.clock });
  headers = (await platformAdmin()).headers;
});
afterEach(teardown);

const get = (path = '') => h.call(`${URL}${path}`, { headers });
const post = (path: string, json: object = {}) =>
  h.call(`${URL}${path}`, { method: 'POST', headers, json });
const detail = async (id: string) => (await (await get(`/${id}`)).json()) as Record<string, any>;
const audits = (action: string) =>
  all<{ target_id: string; detail: string | null }>(
    h.env.DB,
    'SELECT target_id, detail FROM audit_log WHERE action = ?',
    [action],
  );

describe('GET /access-requests', () => {
  it('lists pending by default, newest submit first, with the pending count', async () => {
    const a = await seed(ctx, addr(), {}, 1000);
    const b = await seed(ctx, addr(), {}, 2000);
    const res = await get();
    expect(res.status).toBe(200);
    expect(res.headers.get('cache-control')).toBe('no-store');
    const body = (await res.json()) as { items: { id: string; state: string }[]; pending: number };
    expect(body.items.map((i) => i.id).slice(0, 2)).toEqual([b, a]);
    expect(body.items.every((i) => i.state === 'pending')).toBe(true);
    expect(body.pending).toBeGreaterThanOrEqual(2);
  });

  it('filters by derived state and searches name, email and org', async () => {
    const email = addr();
    const invited = await seed(ctx, email, { org: 'Zebra Works' });
    await linkInvitation(ctx, invited, email);
    const accepted = addr();
    const doneId = await seed(ctx, accepted);
    await linkInvitation(ctx, doneId, accepted, { accepted: true });
    const declined = await seed(ctx, addr());
    await post(`/${declined}/decline`);
    const ids = async (query: string) =>
      ((await (await get(query)).json()) as { items: { id: string }[] }).items.map((i) => i.id);
    expect(await ids('?state=invited')).toEqual([invited]);
    expect(await ids('?state=done')).toEqual([doneId]);
    expect(await ids('?state=declined')).toEqual([declined]);
    expect(await ids('?state=all&q=zebra')).toEqual([invited]);
    expect(await ids(`?state=all&q=${encodeURIComponent(accepted.slice(0, 12))}`)).toContain(
      doneId,
    );
  });

  it('pages with a cursor', async () => {
    for (let i = 0; i < 3; i++) await seed(ctx, addr(), {}, 5_000_000 + i);
    const first = (await (await get('?state=all&q=routes.example&limit=2')).json()) as {
      items: { id: string }[];
      nextCursor: string | null;
    };
    expect(first.items).toHaveLength(2);
    expect(first.nextCursor).not.toBeNull();
    const second = (await (
      await get(`?state=all&q=routes.example&limit=2&cursor=${first.nextCursor}`)
    ).json()) as { items: { id: string }[] };
    expect(second.items.length).toBeGreaterThan(0);
    expect(second.items.some((i) => first.items.some((f) => f.id === i.id))).toBe(false);
  });

  it('refuses a cursor that does not decode', async () => {
    const res = await get('?cursor=!!!');
    expect(res.status).toBe(422);
  });

  it('keeps the order when a request is resubmitted between pages', async () => {
    const ids = [];
    for (let i = 0; i < 3; i++)
      ids.push(await seed(ctx, `order${i}@order.example`, {}, 6_000_000 + i));
    const first = (await (await get('?state=all&q=order.example&limit=1')).json()) as {
      items: { id: string }[];
      nextCursor: string;
    };
    await run(h.env.DB, 'UPDATE access_requests SET last_submitted_at = ? WHERE id = ?', [
      9_000_000,
      ids[0],
    ]);
    const rest = (await (
      await get(`?state=all&q=order.example&limit=5&cursor=${first.nextCursor}`)
    ).json()) as { items: { id: string }[] };
    expect([first.items[0]?.id, ...rest.items.map((i) => i.id)]).toEqual([...ids].reverse());
  });

  it('refuses a caller who is not a platform admin', async () => {
    expect((await h.call(URL)).status).toBe(401);
  });
});

describe('GET /access-requests/{id}', () => {
  it('returns the detail with invitations and a known-user flag', async () => {
    const email = addr();
    const id = await seed(ctx, email);
    const inv = await linkInvitation(ctx, id, email, { revoked: true });
    const body = await detail(id);
    expect(body).toMatchObject({ id, state: 'pending', submitCount: 1, declineMail: 'none' });
    expect(body.invitations).toEqual([expect.objectContaining({ id: inv, state: 'revoked' })]);
    expect(body.flags).toEqual({ userId: null, orgs: [] });
  });

  it('404 for an unknown id', async () => {
    const res = await get('/nope');
    expect(res.status).toBe(404);
    expect(((await res.json()) as { code: string }).code).toBe('ACCESS_REQUEST_NOT_FOUND');
  });
});

describe('decline, reopen and delete', () => {
  it('declines a pending request, audited without the address', async () => {
    const id = await seed(ctx, addr());
    const res = await post(`/${id}/decline`, { email: false });
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ state: 'declined', declineMail: 'none' });
    const rows = (await audits('access_request.decline')).filter((a) => a.target_id === id);
    expect(rows).toHaveLength(1);
    expect(JSON.parse(rows[0]?.detail ?? '{}')).toEqual({ emailed: false });
  });

  it('a second decline is 409 and an unknown id is 404', async () => {
    const id = await seed(ctx, addr());
    await post(`/${id}/decline`);
    const again = await post(`/${id}/decline`);
    expect(again.status).toBe(409);
    expect(((await again.json()) as { code: string }).code).toBe('ACCESS_REQUEST_NOT_PENDING');
    expect((await post('/nope/decline')).status).toBe(404);
  });

  it('refuses to decline an invited or done request', async () => {
    const email = addr();
    const id = await seed(ctx, email);
    await linkInvitation(ctx, id, email);
    expect((await post(`/${id}/decline`)).status).toBe(409);
    const doneEmail = addr();
    const doneId = await seed(ctx, doneEmail);
    await linkInvitation(ctx, doneId, doneEmail, { accepted: true });
    expect((await post(`/${doneId}/decline`)).status).toBe(409);
  });

  it('decline with email sends the notice and records it', async () => {
    const sent: { to: string }[] = [];
    h.env.EMAIL = {
      send: async (m: { to: string }) => {
        sent.push(m);
        return { messageId: 'm1' };
      },
    } as never;
    const email = addr();
    const id = await seed(ctx, email);
    const body = (await (await post(`/${id}/decline`, { email: true })).json()) as {
      declineMail: string;
    };
    expect(body.declineMail).toBe('sent');
    expect(sent.map((m) => m.to)).toEqual([email]);
  });

  it('sends no notice to an address that is not valid and records failed', async () => {
    const sent: unknown[] = [];
    h.env.EMAIL = {
      send: async (m: unknown) => {
        sent.push(m);
        return { messageId: 'm1' };
      },
    } as never;
    const id = await seed(ctx, addr());
    await run(h.env.DB, "UPDATE access_requests SET email = 'nobody' WHERE id = ?", [id]);
    const res = await post(`/${id}/decline`, { email: true });
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ state: 'declined', declineMail: 'failed' });
    expect(sent).toHaveLength(0);
  });

  it('a failed notice still declines and records failed', async () => {
    h.env.EMAIL = {
      send: async () => {
        throw new Error('down');
      },
    } as never;
    const id = await seed(ctx, addr());
    const res = await post(`/${id}/decline`, { email: true });
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ state: 'declined', declineMail: 'failed' });
  });

  it('reopens a declined request, and refuses a pending one', async () => {
    const id = await seed(ctx, addr());
    expect((await post(`/${id}/reopen`)).status).toBe(409);
    await post(`/${id}/decline`);
    const res = await post(`/${id}/reopen`);
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ state: 'pending', declinedAt: null });
    expect((await post('/nope/reopen')).status).toBe(404);
    expect(await audits('access_request.reopen')).toHaveLength(1);
  });

  it('reopen is 409 ACCESS_REQUEST_EXISTS when the address has another open request', async () => {
    const email = addr();
    const declined = await seed(ctx, email);
    await post(`/${declined}/decline`);
    await seed(ctx, email);
    const res = await post(`/${declined}/reopen`);
    expect(res.status).toBe(409);
    expect(((await res.json()) as { code: string }).code).toBe('ACCESS_REQUEST_EXISTS');
  });

  it('deletes in any state with 204 and keeps the invitation row', async () => {
    const email = addr();
    const id = await seed(ctx, email);
    const inv = await linkInvitation(ctx, id, email, { accepted: true });
    const res = await h.call(`${URL}/${id}`, { method: 'DELETE', headers });
    expect(res.status).toBe(204);
    expect(await res.text()).toBe('');
    expect(await first(h.env.DB, 'SELECT 1 FROM access_requests WHERE id = ?', [id])).toBeNull();
    expect(
      await first<{ access_request_id: string }>(
        h.env.DB,
        'SELECT access_request_id FROM platform_invitations WHERE id = ?',
        [inv],
      ),
    ).toEqual({ access_request_id: id });
    expect((await audits('access_request.delete')).map((a) => a.target_id)).toEqual([id]);
    expect((await h.call(`${URL}/${id}`, { method: 'DELETE', headers })).status).toBe(404);
  });

  it('writes need a fresh sign-in', async () => {
    const id = await seed(ctx, addr());
    await editSessionAuthority(h.env.DB, 'UPDATE sessions SET auth_time = ?', [
      h.clock.now() - 30 * DAY,
    ]);
    expect((await post(`/${id}/decline`)).status).toBe(403);
  });
});
