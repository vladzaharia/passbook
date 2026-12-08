import { beforeAll, describe, expect, it } from 'vitest';
import { fakeRateLimiter } from '../../../../test/helpers/fakes.ts';
import { makeSession, makeUser } from '../../../../test/helpers/index.ts';
import { createApp } from '../../app.ts';
import { all, first, run } from '../../platform/db.ts';
import { jobCtxOf } from '../delivery/delivery-test-fixtures.ts';
import { setupTenantTestAuth, type TenantTestAuth } from '../passes/tenant-test-fixtures.ts';
import { ACCESS, accessTemplate } from '../scan/access-test-fixtures.ts';
import { kit, setupActionFixture } from '../scan/act-test-fixtures.ts';
import { ORIGIN } from '../scan/test-kit.ts';
import { expireExports } from './export.ts';
import { runErase } from './jobs.ts';
import { sweepable } from './repo-erase.ts';

type Hdrs = Record<string, string>;
let fake: TenantTestAuth;
let tpl: string;
let send: (method: string, path: string, headers: Hdrs, body?: unknown) => Promise<Response>;
const db = () => kit.env.DB;
const q = () => `orgId=${kit.org.id}`;
const DAY = 86_400_000;

beforeAll(async () => {
  await setupActionFixture();
  tpl = await accessTemplate(ACCESS);
  fake = await setupTenantTestAuth(kit);
  const app = createApp({ stores: fake.stores, clock: kit.clock });
  send = (method, path, headers, body) =>
    Promise.resolve(
      app.request(
        `${ORIGIN}/api/v1${path}`,
        {
          method,
          headers: { ...headers, 'content-type': 'application/json' },
          ...(body === undefined ? {} : { body: JSON.stringify(body) }),
        },
        kit.env,
      ),
    );
});

const holder = async () => {
  const user = await makeUser(kit.fx);
  const session = await makeSession(kit.fx, { userId: user.id, amr: 'magic_link' });
  const pass = await kit.scanPass(tpl, { plan: 'guest' }, { holderEmail: user.primaryEmail });
  await run(db(), 'UPDATE passes SET owner_user_id = ? WHERE id = ?', [user.id, pass.id]);
  const headers = { ...session.headers, origin: 'https://wallet.test' } as Hdrs;
  return { user, pass, headers };
};

const file = async (h: Hdrs, kind: 'export' | 'erasure') =>
  (await (await send('POST', '/me/data-requests', h, { orgId: kit.org.id, kind })).json()) as {
    id: string;
    startsAt: number | null;
  };

const endGrace = (id: string) =>
  run(db(), 'UPDATE data_requests SET erase_lease_until = 1 WHERE id = ?', [id]);

describe('a holder withdraws', () => {
  const withdraw = (h: Hdrs, id: string) => send('POST', `/me/data-requests/${id}/withdraw`, h);

  it('their own open request, and an erasure inside its grace, with the email and note gone', async () => {
    const h = await holder();
    const exp = await file(h.headers, 'export');
    const era = await file(h.headers, 'erasure');
    expect((await withdraw(h.headers, exp.id)).status).toBe(200);
    expect(await (await withdraw(h.headers, era.id)).json()).toMatchObject({ state: 'withdrawn' });
    const rows = await all<{ state: string; closed_by: string; note: string | null; v: number }>(
      db(),
      'SELECT state, closed_by, note, row_version AS v FROM data_requests WHERE user_id = ?',
      [h.user.id],
    );
    expect(rows).toHaveLength(2);
    for (const r of rows)
      expect(r).toMatchObject({
        state: 'withdrawn',
        closed_by: `u:${h.user.id}`,
        note: null,
        v: 1,
      });
  });

  it('not once the erasure has started, nor twice', async () => {
    const h = await holder();
    const era = await file(h.headers, 'erasure');
    await endGrace(era.id);
    expect((await withdraw(h.headers, era.id)).status).toBe(409);
    const exp = await file(h.headers, 'export');
    expect((await withdraw(h.headers, exp.id)).status).toBe(200);
    expect((await withdraw(h.headers, exp.id)).status).toBe(409);
  });

  it("not another person's request", async () => {
    const mine = await holder();
    const other = await holder();
    const req = await file(mine.headers, 'export');
    expect((await withdraw(other.headers, req.id)).status).toBe(404);
    expect(
      (
        await first<{ state: string }>(db(), 'SELECT state FROM data_requests WHERE id = ?', [
          req.id,
        ])
      )?.state,
    ).toBe('open');
  });

  it('files the request and its pass rows under the holder and org', async () => {
    const h = await holder();
    const req = await file(h.headers, 'export');
    expect(
      await first(
        db(),
        'SELECT 1 AS n FROM data_requests WHERE id = ? AND user_id = ? AND org_id = ?',
        [req.id, h.user.id, kit.org.id],
      ),
    ).not.toBeNull();
    expect(
      await first(
        db(),
        'SELECT 1 AS n FROM data_request_passes WHERE request_id = ? AND pass_id = ?',
        [req.id, h.pass.id],
      ),
    ).not.toBeNull();
  });
});

describe('a holder erasure', () => {
  it('erases the pass rows and fences the snapshot, and leaves a pass that changed hands', async () => {
    const mine = await holder();
    const moved = await holder();
    const digest = (id: string) => `grace-${id}`;
    for (const p of [mine.pass, moved.pass])
      await run(
        db(),
        "INSERT INTO pass_quad_codes (id, org_id, mode, source, pass_id, quad_ref, key_version, expires_at, created_at) VALUES (?, ?, 'live', 'guest', ?, ?, 1, 9, 1)",
        [`q-${p.id}`, kit.org.id, p.id, digest(p.id)],
      );
    const a = await file(mine.headers, 'erasure');
    const b = await file(moved.headers, 'erasure');
    // A transfer is refused outside its own flow, so the listed owner's fence is what changes.
    await run(db(), "UPDATE data_request_passes SET fence = 'someone-else' WHERE request_id = ?", [
      b.id,
    ]);
    await endGrace(a.id);
    await endGrace(b.id);
    await runErase(jobCtxOf(kit), a.id);
    await runErase(jobCtxOf(kit), b.id);
    const gone = (p: string) =>
      first(db(), 'SELECT 1 AS n FROM pass_quad_codes WHERE pass_id = ?', [p]);
    expect(await first(db(), 'SELECT 1 AS n FROM passes WHERE id = ?', [mine.pass.id])).toBeNull();
    expect(await gone(mine.pass.id)).toBeNull();
    expect(
      await first(db(), 'SELECT 1 AS n FROM passes WHERE id = ?', [moved.pass.id]),
    ).not.toBeNull();
    expect(await gone(moved.pass.id)).not.toBeNull();
    const snap = await first<{ phase: string; scrub_id: string | null; fence: string | null }>(
      db(),
      'SELECT phase, scrub_id, fence FROM data_request_passes WHERE request_id = ?',
      [a.id],
    );
    expect(snap).toMatchObject({ phase: 'scrubbed' });
    expect(snap?.scrub_id).not.toBeNull();
    expect(snap?.fence).not.toBeNull();
  });

  it('shows when it starts, runs nothing inside the grace and can be withdrawn by the admin', async () => {
    const h = await holder();
    const era = await file(h.headers, 'erasure');
    expect(era.startsAt).toBeGreaterThan(kit.clock.now());
    await runErase(jobCtxOf(kit), era.id);
    expect(await first(db(), 'SELECT 1 AS n FROM passes WHERE id = ?', [h.pass.id])).not.toBeNull();
    const row = await first<{ last: number | null }>(
      db(),
      'SELECT erase_last_at AS last FROM data_requests WHERE id = ?',
      [era.id],
    );
    expect(row?.last).toBeNull();
    expect((await sweepable(db(), 50, kit.clock.now())).some((r) => r.id === era.id)).toBe(false);
    const res = await send('POST', `/data-requests/${era.id}/withdraw?${q()}`, fake.admin());
    expect(await res.json()).toMatchObject({ state: 'withdrawn', startsAt: null });
  });

  it('cannot be withdrawn by the admin once it has started', async () => {
    const h = await holder();
    const era = await file(h.headers, 'erasure');
    await endGrace(era.id);
    const res = await send('POST', `/data-requests/${era.id}/withdraw?${q()}`, fake.admin());
    expect(res.status).toBe(409);
  });

  it('refuses an admin request for a person with a holder request already open', async () => {
    const h = await holder();
    await file(h.headers, 'erasure');
    const res = await send('POST', `/data-requests?${q()}`, fake.admin(), {
      kind: 'erasure',
      contactEmail: h.user.primaryEmail,
      verifiedBy: 'in_person',
    });
    expect(res.status).toBe(409);
    expect(await res.json()).toMatchObject({ code: 'DATA_REQUEST_DUPLICATE' });
  });

  it('is rate limited per user', async () => {
    const h = await holder();
    const env = kit.env as unknown as { RL_LOGIN: unknown };
    const before = env.RL_LOGIN;
    env.RL_LOGIN = fakeRateLimiter({ limit: 0 });
    try {
      const res = await send('POST', '/me/data-requests', h.headers, {
        orgId: kit.org.id,
        kind: 'erasure',
      });
      expect(res.status).toBe(429);
    } finally {
      env.RL_LOGIN = before;
    }
  });
});

describe('a holder export download', () => {
  const approvedExport = async (h: Awaited<ReturnType<typeof holder>>) => {
    const made = await file(h.headers, 'export');
    const open = (await (await send('GET', `/data-requests?${q()}`, fake.admin())).json()) as {
      items: { id: string; rowVersion: number }[];
    };
    const row = open.items.find((r) => r.id === made.id);
    await send('POST', `/data-requests/${made.id}/approve?${q()}`, fake.admin(), {
      rowVersion: row?.rowVersion,
    });
    return made.id;
  };

  it('streams the own finished export as an attachment, once audited, and not to anyone else', async () => {
    const h = await holder();
    const id = await approvedExport(h);
    const res = await send('GET', `/me/data-requests/${id}/export`, h.headers);
    expect(res.status).toBe(200);
    expect(res.headers.get('content-disposition')).toContain('attachment');
    expect(res.headers.get('cache-control')).toContain('no-store');
    expect(JSON.parse(await res.text())).toMatchObject({ requestId: id });
    const audit = await first<{ detail: string }>(
      db(),
      "SELECT detail FROM audit_log WHERE action = 'data_request.download' AND target_id = ?",
      [id],
    );
    expect(audit?.detail).toBe('{}');
    const other = await holder();
    expect((await send('GET', `/me/data-requests/${id}/export`, other.headers)).status).toBe(404);
  });

  it('is not found while open, and after its week', async () => {
    const waiting = await holder();
    const open = await file(waiting.headers, 'export');
    expect((await send('GET', `/me/data-requests/${open.id}/export`, waiting.headers)).status).toBe(
      404,
    );
    const h = await holder();
    const id = await approvedExport(h);
    expect((await send('GET', `/me/data-requests/${id}/export`, h.headers)).status).toBe(200);
    const late = { ...jobCtxOf(kit), clock: { now: () => kit.clock.now() + 8 * DAY } } as never;
    await expireExports(late);
    expect((await send('GET', `/me/data-requests/${id}/export`, h.headers)).status).toBe(404);
  });
});

describe('the holder org list', () => {
  it('lists the orgs where the person holds a pass, and none for a stranger', async () => {
    const h = await holder();
    const res = await send('GET', '/me/data-requests/orgs', h.headers);
    expect(await res.json()).toEqual({ items: [{ orgId: kit.org.id, name: kit.org.name }] });
    const user = await makeUser(kit.fx);
    const session = await makeSession(kit.fx, { userId: user.id, amr: 'magic_link' });
    const none = await send('GET', '/me/data-requests/orgs', {
      ...session.headers,
      origin: 'https://wallet.test',
    });
    expect(await none.json()).toEqual({ items: [] });
  });
});
