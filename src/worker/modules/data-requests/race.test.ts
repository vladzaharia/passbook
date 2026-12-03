import { beforeAll, describe, expect, it, vi } from 'vitest';
import { makeSession, makeUser } from '../../../../test/helpers/index.ts';
import { createApp } from '../../app.ts';
import { all, first, run } from '../../platform/db.ts';
import { sha256Hex } from '../../platform/ids.ts';
import { jobCtxOf } from '../delivery/delivery-test-fixtures.ts';
import { setupTenantTestAuth, type TenantTestAuth } from '../passes/tenant-test-fixtures.ts';
import { ACCESS, accessTemplate } from '../scan/access-test-fixtures.ts';
import { kit, setupActionFixture } from '../scan/act-test-fixtures.ts';
import { ORIGIN } from '../scan/test-kit.ts';

const skip = vi.hoisted(() => ({ overlap: false }));
vi.mock('./repo.ts', async (orig) => {
  const real = await orig<typeof import('./repo.ts')>();
  return {
    ...real,
    overlapsOpen: (...a: Parameters<typeof real.overlapsOpen>) =>
      skip.overlap ? Promise.resolve(false) : real.overlapsOpen(...a),
  };
});

const { createMyDataRequest } = await import('./service-holder.ts');
const { passRefs } = await import('./service.ts');
const { lostRace } = await import('./repo-overlap.ts');

let fake: TenantTestAuth;
let tpl: string;
const db = () => kit.env.DB;
const org = () => kit.org.id;

beforeAll(async () => {
  await setupActionFixture();
  tpl = await accessTemplate(ACCESS);
  fake = await setupTenantTestAuth(kit);
});

/** A request of another subject that already holds `passId`; `at` orders it against a later filing. */
async function competitor(n: string, passId: string, at: number) {
  const [ref] = await passRefs(kit.env, org(), [passId]);
  const id = `${n}-${org()}`;
  await run(
    db(),
    `INSERT INTO data_requests (id, org_id, kind, state, subject_key, verified_by, created_at, due_at, row_version)
     VALUES (?, ?, 'erasure', 'open', ?, 'in_person', ?, ?, 0)`,
    [id, org(), `sk-${id}`, at, at + 1],
  );
  await run(
    db(),
    'INSERT INTO data_request_passes (request_id, pass_ref, pass_id, fence) VALUES (?, ?, ?, ?)',
    [id, ref?.ref, passId, ref?.fence],
  );
  return id;
}

describe('two filings for one pass', () => {
  it('withdraws and audits the holder request that loses, and the earlier one stays', async () => {
    const user = await makeUser(kit.fx);
    const session = await makeSession(kit.fx, { userId: user.id, amr: 'magic_link' });
    const pass = await kit.scanPass(tpl, { plan: 'guest' }, { holderEmail: user.primaryEmail });
    await run(db(), 'UPDATE passes SET owner_user_id = ? WHERE id = ?', [user.id, pass.id]);
    const first_ = await competitor('early', pass.id, 1);
    skip.overlap = true;
    try {
      await expect(
        createMyDataRequest(jobCtxOf(kit), user.id, await sha256Hex(session.cookieValue), {
          orgId: org(),
          kind: 'erasure',
        }),
      ).rejects.toMatchObject({ code: 'DATA_REQUEST_DUPLICATE' });
    } finally {
      skip.overlap = false;
    }
    const mine = await first<{ id: string; state: string }>(
      db(),
      'SELECT id, state FROM data_requests WHERE user_id = ?',
      [user.id],
    );
    expect(mine?.state).toBe('withdrawn');
    const audit = await first<{ detail: string }>(
      db(),
      "SELECT detail FROM audit_log WHERE action = 'data_request.withdraw' AND target_id = ?",
      [mine?.id],
    );
    expect(JSON.parse(audit?.detail ?? '{}')).toMatchObject({ reason: 'duplicate' });
    expect(await lostRace(db(), first_)).toBe(false);
  });

  it('breaks a tie on the id, so exactly one of two filings loses', async () => {
    const pass = await kit.scanPass(
      tpl,
      { plan: 'guest' },
      { holderEmail: `tie-${org().slice(-6)}@example.test` },
    );
    const a = await competitor('a', pass.id, 5);
    const b = await competitor('b', pass.id, 5);
    expect([await lostRace(db(), a), await lostRace(db(), b)]).toEqual([false, true]);
  });
});

describe('approve', () => {
  it('leaves out a pass another open erasure already holds', async () => {
    const person = `take-${org().slice(-6)}@example.test`;
    await kit.scanPass(tpl, { plan: 'guest' }, { holderEmail: person });
    const app = createApp({ stores: fake.stores, clock: kit.clock });
    const send = (path: string, body: unknown) =>
      Promise.resolve(
        app.request(
          `${ORIGIN}/api/v1${path}?orgId=${org()}`,
          {
            method: 'POST',
            headers: { ...fake.admin(), 'content-type': 'application/json' },
            body: JSON.stringify(body),
          },
          kit.env,
        ),
      );
    const made = (await (
      await send('/data-requests', {
        kind: 'erasure',
        contactEmail: person,
        verifiedBy: 'in_person',
      })
    ).json()) as { id: string; rowVersion: number };
    const later = await kit.scanPass(tpl, { plan: 'guest' }, { holderEmail: person });
    await competitor('held', later.id, 1);
    const res = await send(`/data-requests/${made.id}/approve`, { rowVersion: made.rowVersion });
    expect(res.status).toBe(200);
    const rows = await all<{ pass_id: string }>(
      db(),
      'SELECT pass_id FROM data_request_passes WHERE request_id = ?',
      [made.id],
    );
    expect(rows).toHaveLength(1);
    expect(rows.some((r) => r.pass_id === later.id)).toBe(false);
  });
});

describe('a holder export', () => {
  it('is not served past its week, with no sweep run, and downloads are rate limited', async () => {
    const user = await makeUser(kit.fx);
    const session = await makeSession(kit.fx, { userId: user.id, amr: 'magic_link' });
    const headers = { ...session.headers, origin: 'https://wallet.test' };
    const key = `exports/${org()}/ttl-${user.id}.json`;
    await kit.env.BUCKET.put(key, '{}');
    const closed = kit.clock.now() - 8 * 86_400_000;
    await run(
      db(),
      `INSERT INTO data_requests (id, org_id, user_id, kind, state, export_key, created_at, due_at, closed_at, row_version)
       VALUES ('ttl-1', ?, ?, 'export', 'done', ?, ?, ?, ?, 1)`,
      [org(), user.id, key, closed, closed + 1, closed],
    );
    const app = createApp({ stores: fake.stores, clock: kit.clock });
    const get = () =>
      Promise.resolve(
        app.request(`${ORIGIN}/api/v1/me/data-requests/ttl-1/export`, { headers }, kit.env),
      );
    expect((await get()).status).toBe(404);
    const list = (await (
      await Promise.resolve(app.request(`${ORIGIN}/api/v1/me/data-requests`, { headers }, kit.env))
    ).json()) as { items: { exportReady: boolean; timeZone: string }[] };
    expect(list.items[0]).toMatchObject({ exportReady: false, timeZone: expect.any(String) });
    await run(db(), 'UPDATE data_requests SET closed_at = ? WHERE id = ?', [
      kit.clock.now(),
      'ttl-1',
    ]);
    expect((await get()).status).toBe(200);
    const env = kit.env as unknown as { RL_LOGIN: unknown };
    const before = env.RL_LOGIN;
    const { fakeRateLimiter } = await import('../../../../test/helpers/fakes.ts');
    env.RL_LOGIN = fakeRateLimiter({ limit: 0 });
    try {
      expect((await get()).status).toBe(429);
    } finally {
      env.RL_LOGIN = before;
    }
  });
});
