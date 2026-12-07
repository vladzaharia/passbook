import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { expectProblem } from '../../../../../test/helpers/denial.ts';
import { run } from '../../../platform/db.ts';
import { createDetachedContext, type ServiceContext } from '../../../platform/service-context.ts';
import { platformAdmin, seed } from '../../access-requests/access-requests-test-fixtures.ts';
import { DAY, oneOf, type Rig, rig, teardown } from './invitations-test-fixtures.ts';

// The pre-check can be switched off to exercise the guard inside the batch (a change between check and write).
const gate = vi.hoisted(() => ({ skip: false }));
vi.mock('../../access-requests/links.ts', async (original) => {
  const mod = await original<typeof import('../../access-requests/links.ts')>();
  return {
    ...mod,
    assertRequestPending: (...args: Parameters<typeof mod.assertRequestPending>) =>
      gate.skip ? Promise.resolve() : mod.assertRequestPending(...args),
  };
});

let r: Rig;
let ctx: ServiceContext;
let headers: Record<string, string>;
beforeEach(async () => {
  gate.skip = false;
  r = await rig();
  ctx = createDetachedContext(r.h.env, { clock: r.h.clock });
  headers = (await platformAdmin()).headers;
});
afterEach(teardown);

const call = (path: string, init: { method?: string; json?: object } = {}) =>
  r.h.call(`/api/v1/platform${path}`, { method: 'POST', headers, ...init });
const create = (email: string, accessRequestId: string) =>
  call('/invitations', { json: { email, groups: [], developer: true, accessRequestId } });
const stateOf = async (id: string) =>
  (
    (await (await r.h.call(`/api/v1/platform/access-requests/${id}`, { headers })).json()) as {
      state: string;
    }
  ).state;
const linked = async (invitationId: string) =>
  (
    await oneOf(r, 'SELECT access_request_id AS a FROM platform_invitations WHERE id = ?', [
      invitationId,
    ])
  )?.a;

describe('POST /platform/invitations with accessRequestId', () => {
  it('links the request, which then reads invited; a second create is refused', async () => {
    const email = r.addr('maya@lin.test');
    const id = await seed(ctx, email);
    const res = await create(email, id);
    expect(res.status).toBe(201);
    const inv = (await res.json()) as { id: string };
    expect(await linked(inv.id)).toBe(id);
    expect(await stateOf(id)).toBe('invited');
    await expectProblem(await create(email, id), 409, 'ACCESS_REQUEST_NOT_PENDING');
    expect(
      await oneOf(
        r,
        "SELECT 1 AS n FROM audit_log WHERE action = 'access_request.invite' AND target_id = ?",
        [id],
      ),
    ).toBeTruthy();
  });

  it('allows a new invitation after a revoke', async () => {
    const email = r.addr('rev@lin.test');
    const id = await seed(ctx, email);
    const inv = (await (await create(email, id)).json()) as { id: string };
    expect((await call(`/invitations/${inv.id}`, { method: 'DELETE' })).status).toBeLessThan(300);
    expect(await stateOf(id)).toBe('pending');
    expect((await create(email, id)).status).toBe(201);
    expect(await stateOf(id)).toBe('invited');
  });

  it('allows a new invitation after the old one expires', async () => {
    const email = r.addr('exp@lin.test');
    const id = await seed(ctx, email);
    expect((await create(email, id)).status).toBe(201);
    r.h.clock.advance(9 * DAY);
    headers = (await platformAdmin()).headers;
    expect(await stateOf(id)).toBe('pending');
    expect((await create(email, id)).status).toBe(201);
  });

  it('keeps the id on a resend', async () => {
    const email = r.addr('resend@lin.test');
    const id = await seed(ctx, email);
    const inv = (await (await create(email, id)).json()) as { id: string };
    const res = await call(`/invitations/${inv.id}/resend`);
    expect(res.status).toBeLessThan(300);
    const next = (await res.json()) as { id: string };
    expect(next.id).not.toBe(inv.id);
    expect(await linked(next.id)).toBe(id);
    expect(await stateOf(id)).toBe('invited');
  });

  it('refuses a declined request and a deleted one', async () => {
    const declined = await seed(ctx, r.addr('no@lin.test'));
    expect((await call(`/access-requests/${declined}/decline`, { json: {} })).status).toBe(200);
    await expectProblem(
      await create(r.addr('no@lin.test'), declined),
      409,
      'ACCESS_REQUEST_NOT_PENDING',
    );
    const gone = await seed(ctx, r.addr('gone@lin.test'));
    await run(r.h.env.DB, 'DELETE FROM access_requests WHERE id = ?', [gone]);
    await expectProblem(
      await create(r.addr('gone@lin.test'), gone),
      409,
      'ACCESS_REQUEST_NOT_PENDING',
    );
  });
});

describe('resend and the guards', () => {
  const statusOf = async (id: string) =>
    (await oneOf(r, 'SELECT revoked_at AS x FROM platform_invitations WHERE id = ?', [id]))?.x;

  it('refuses a resend for a declined request and leaves the old invitation standing', async () => {
    const email = r.addr('dec@lin.test');
    const id = await seed(ctx, email);
    const inv = (await (await create(email, id)).json()) as { id: string };
    r.h.clock.advance(9 * DAY);
    headers = (await platformAdmin()).headers;
    expect((await call(`/access-requests/${id}/decline`, { json: {} })).status).toBe(200);
    await expectProblem(
      await call(`/invitations/${inv.id}/resend`),
      409,
      'ACCESS_REQUEST_NOT_PENDING',
    );
    expect(await statusOf(inv.id)).toBeNull();
  });

  it('resends without the link when the request was deleted', async () => {
    const email = r.addr('del@lin.test');
    const id = await seed(ctx, email);
    const inv = (await (await create(email, id)).json()) as { id: string };
    await run(r.h.env.DB, 'DELETE FROM access_requests WHERE id = ?', [id]);
    const res = await call(`/invitations/${inv.id}/resend`);
    expect(res.status).toBe(201);
    const next = (await res.json()) as { id: string };
    expect(await linked(next.id)).toBeNull();
    expect(await statusOf(inv.id)).not.toBeNull();
  });

  it('refuses an invitation to another address than the request', async () => {
    const id = await seed(ctx, r.addr('own@lin.test'));
    await expectProblem(
      await create(r.addr('other@lin.test'), id),
      409,
      'ACCESS_REQUEST_NOT_PENDING',
    );
    gate.skip = true;
    await expectProblem(
      await create(r.addr('other@lin.test'), id),
      409,
      'ACCESS_REQUEST_NOT_PENDING',
    );
  });

  it('maps a request that changed after the pre-check to 409 and writes nothing', async () => {
    const email = r.addr('race@lin.test');
    const id = await seed(ctx, email);
    gate.skip = true;
    expect((await call(`/access-requests/${id}/decline`, { json: {} })).status).toBe(200);
    await expectProblem(await create(email, id), 409, 'ACCESS_REQUEST_NOT_PENDING');
    expect(
      await oneOf(r, 'SELECT 1 AS n FROM platform_invitations WHERE email = ?', [email]),
    ).toBeFalsy();
  });

  it('undoes the prepared org when the guard fails', async () => {
    const email = r.addr('undo@lin.test');
    const id = await seed(ctx, email);
    gate.skip = true;
    expect((await call(`/access-requests/${id}/decline`, { json: {} })).status).toBe(200);
    const res = await call('/invitations', {
      json: {
        email,
        groups: [],
        developer: true,
        accessRequestId: id,
        orgs: [{ mode: 'new', name: 'Lin Co', slug: 'lin-co-undo' }],
      },
    });
    await expectProblem(res, 409, 'ACCESS_REQUEST_NOT_PENDING');
    expect(await oneOf(r, "SELECT 1 AS n FROM orgs WHERE slug = 'lin-co-undo'")).toBeFalsy();
    expect(
      await oneOf(r, 'SELECT 1 AS n FROM org_invitations WHERE email = ? AND revoked_at IS NULL', [
        email,
      ]),
    ).toBeFalsy();
  });
});
