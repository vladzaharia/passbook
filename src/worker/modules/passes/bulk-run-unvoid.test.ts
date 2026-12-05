import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { expectProblem } from '../../../../test/helpers/denial.ts';
import { makeOrg, makeSession, makeUser } from '../../../../test/helpers/index.ts';
import { createApp } from '../../app.ts';
import { all, first, run } from '../../platform/db.ts';
import { STEP_UP_SECONDS } from '../../platform/sign-in-guard.ts';
import { jobCtxOf } from '../delivery/delivery-test-fixtures.ts';
import { grantKitMembership } from './apple-release-test-fixtures.ts';
import { runBulkChunk } from './bulk-run-chunk.ts';
import { voidByKey } from './bulk-run-core.ts';
import { setupVoidKit } from './connection-void-test-fixtures.ts';
import { readRun } from './repo-bulk-runs.ts';
import { getPass } from './repo-read-pass.ts';
import { unvoidPass } from './service.ts';
import { setupTenantTestAuth, type TenantTestAuth } from './tenant-test-fixtures.ts';

let v: Awaited<ReturnType<typeof setupVoidKit>>;
let auth: TenantTestAuth;
let app: ReturnType<typeof createApp>;
const ORIGIN = 'https://wallet.test';
const person = { type: 'user', id: 'u1' } as const;

beforeAll(async () => {
  v = await setupVoidKit();
  auth = await setupTenantTestAuth(v.kit, [v.kit.org.id]);
  app = createApp({ stores: auth.stores, clock: v.kit.clock });
});
// Each test starts from no live run.
afterEach(() => run(v.kit.env.DB, 'DELETE FROM pass_bulk_locks'));

let refs = 0;
const voided = async (connection: string) => {
  const id = await v.connectionPass(connection, `u${++refs}`);
  await v.markMissing(id, 'void');
  return id;
};

const call = (headers: Record<string, string>, body: object) =>
  app.request(
    `${ORIGIN}/api/v1/passes/bulk-runs`,
    {
      method: 'POST',
      headers: { ...headers, 'content-type': 'application/json' },
      body: JSON.stringify(body),
    },
    v.kit.env,
  );
const startBody = (connectionId: string, expectCount: number, voidedBy = true) => ({
  action: 'unvoid',
  orgId: v.kit.org.id,
  selection: {
    filter: { connectionId, status: 'voided', ...(voidedBy ? { voidedBy: 'connection' } : {}) },
    expectCount,
  },
});
const startRun = async (connectionId: string, expectCount: number, voidedBy = true) => {
  const res = await call(auth.admin(), startBody(connectionId, expectCount, voidedBy));
  expect(res.status).toBe(202);
  return ((await res.json()) as { id: string }).id;
};
const finishRun = async (id: string) => {
  expect(await runBulkChunk(jobCtxOf(v.kit), id)).toEqual({ more: false });
  return readRun(v.kit.env.DB, id);
};
const statusOf = async (id: string) => (await getPass(v.kit.env.DB, id))?.status;
const count = async (sql: string, ...params: string[]) =>
  (await first<{ n: number }>(v.kit.env.DB, sql, params))?.n ?? 0;

describe('bulk run: unvoid', () => {
  it('restores the connection voids, auditing the run and each pass', async () => {
    const c = await v.connection();
    const ids = [await voided(c), await voided(c)];
    const runId = await startRun(c, 2);
    expect(await finishRun(runId)).toMatchObject({ state: 'done', action: 'unvoid', done: 2 });
    for (const id of ids) {
      expect(await statusOf(id)).toBe('active');
      const audit = await all<{ detail: string }>(
        v.kit.env.DB,
        `SELECT detail FROM audit_log WHERE target_id = ? AND action = 'pass.unvoid'`,
        [id],
      );
      expect(audit.map((a) => JSON.parse(a.detail))).toEqual([{ runId }]);
      expect(
        await count(
          `SELECT COUNT(*) n FROM pass_events WHERE pass_id = ? AND kind = 'pass.unvoided'`,
          id,
        ),
      ).toBe(1);
    }
    const started = await all<{ detail: string }>(
      v.kit.env.DB,
      `SELECT detail FROM audit_log WHERE action = 'pass.bulk_run' AND detail LIKE ?`,
      [`%${runId}%`],
    );
    expect(JSON.parse(started[0]?.detail ?? '{}')).toMatchObject({
      runId,
      action: 'unvoid',
      total: 2,
    });
  });

  it('skips a pass that changed after the snapshot as PASS_CHANGED', async () => {
    const c = await v.connection();
    const [a, b] = [await voided(c), await voided(c)];
    const runId = await startRun(c, 2);
    await run(v.kit.env.DB, 'UPDATE passes SET version = version + 1 WHERE id = ?', [a]);
    expect(await finishRun(runId)).toMatchObject({
      done: 1,
      skipped: 1,
      skippedBy: { PASS_CHANGED: 1 },
    });
    expect([await statusOf(a), await statusOf(b)]).toEqual(['voided', 'active']);
  });

  it('skips a pass whose void stopped being the connection write as VOID_REASON_CHANGED', async () => {
    const c = await v.connection();
    const id = await voided(c);
    const runId = await startRun(c, 1);
    // The marker goes without a new version, so only the in-write check can see it.
    await run(v.kit.env.DB, 'UPDATE passes SET sync_error_code = NULL WHERE id = ?', [id]);
    const before = await getPass(v.kit.env.DB, id);
    // A signed attempt puts its pass file in R2: a refusal on the first attempt puts at most one.
    const puts = vi.spyOn(v.kit.env.BUCKET, 'put');
    try {
      expect(await finishRun(runId)).toMatchObject({
        done: 0,
        skippedBy: { VOID_REASON_CHANGED: 1 },
      });
      expect(puts.mock.calls.length).toBeLessThanOrEqual(1);
    } finally {
      puts.mockRestore();
    }
    expect(await statusOf(id)).toBe('voided');
    expect((await getPass(v.kit.env.DB, id))?.version).toBe(before?.version);
  });

  it('counts an active pass as done and skips a removed one', async () => {
    const c = await v.connection();
    const [active, removed, plain] = [await voided(c), await voided(c), await voided(c)] as [
      string,
      string,
      string,
    ];
    const runId = await startRun(c, 3, false);
    await unvoidPass(jobCtxOf(v.kit), person, active, v.kit.org.id);
    await run(v.kit.env.DB, 'UPDATE passes SET removed_at = 1 WHERE id = ?', [removed]);
    const before = (await getPass(v.kit.env.DB, active))?.version;
    expect(await finishRun(runId)).toMatchObject({
      done: 2,
      skipped: 1,
      skippedBy: { PASS_REMOVED: 1 },
    });
    expect((await getPass(v.kit.env.DB, active))?.version).toBe(before);
    expect(await statusOf(plain)).toBe('active');
  });

  it('skips a pass whose mode is not the run mode, where the chunk decides it', async () => {
    const c = await v.connection();
    const id = await voided(c);
    const runId = await startRun(c, 1);
    // The run and its lock move to test mode together; the pass stays live.
    await run(v.kit.env.DB, "UPDATE pass_bulk_runs SET mode = 'test' WHERE id = ?", [runId]);
    await run(v.kit.env.DB, "UPDATE pass_bulk_locks SET mode = 'test' WHERE run_id = ?", [runId]);
    const before = await getPass(v.kit.env.DB, id);
    expect(await finishRun(runId)).toMatchObject({
      done: 0,
      skippedBy: { PASS_NOT_FOUND: 1 },
    });
    expect(await statusOf(id)).toBe('voided');
    expect((await getPass(v.kit.env.DB, id))?.version).toBe(before?.version);
  });

  it('leaves a void written before voidedSince alone', async () => {
    const c = await v.connection();
    const early = await voided(c);
    v.kit.clock.advance(60_000);
    const late = await voided(c);
    const since = v.kit.clock.now() - 1_000;
    const res = await call(auth.admin(), {
      ...startBody(c, 1),
      selection: {
        filter: { connectionId: c, status: 'voided', voidedBy: 'connection', voidedSince: since },
        expectCount: 1,
      },
    });
    expect(res.status).toBe(202);
    const runId = ((await res.json()) as { id: string }).id;
    const planned = await readRun(v.kit.env.DB, runId);
    if (!planned) throw new Error('Run not found');
    const kept = await v.kit.env.BUCKET.get(voidByKey(planned));
    expect(await kept?.json()).toEqual({ connectionId: c, since });
    expect(await finishRun(runId)).toMatchObject({ done: 1, skipped: 0 });
    expect([await statusOf(early), await statusOf(late)]).toEqual(['voided', 'active']);
  });

  it('allows one active run per org and mode', async () => {
    const c = await v.connection();
    await voided(c);
    const runId = await startRun(c, 1);
    await expectProblem(await call(auth.admin(), startBody(c, 1)), 409, 'BULK_RUN_ACTIVE');
    await finishRun(runId);
    expect(await count('SELECT COUNT(*) n FROM pass_bulk_locks')).toBe(0);
  });
});

describe('POST /passes/bulk-runs unvoid: authority', () => {
  const keyCall = async (
    scopes: Parameters<TenantTestAuth['apiKey']>[0] extends infer O
      ? NonNullable<O extends { scopes?: infer S } ? S : never>
      : never,
    body: object,
    orgId: string | null = v.kit.org.id,
  ) => call(await auth.apiKey({ orgId, scopes }), body);

  it('a passes:write key may start one; passes:read is refused', async () => {
    const c = await v.connection();
    const id = await voided(c);
    const refused = await keyCall(['passes:read'], startBody(c, 1));
    expect(refused.status).toBe(403);
    expect(((await refused.json()) as { code: string }).code).toBe('MISSING_SCOPE');
    expect(await count('SELECT COUNT(*) n FROM pass_bulk_locks')).toBe(0);
    const res = await keyCall(['passes:write'], startBody(c, 1));
    expect(res.status).toBe(202);
    const runId = ((await res.json()) as { id: string }).id;
    expect(await finishRun(runId)).toMatchObject({ state: 'done', done: 1 });
    expect(await statusOf(id)).toBe('active');
  });

  it('a platform key on a personal org answers like an unknown org', async () => {
    const owner = await makeUser(v.kit.fx);
    const personal = await makeOrg(v.kit.fx, { personalUserId: owner.id });
    const body = (orgId: string) => ({
      action: 'unvoid',
      orgId,
      selection: { filter: { status: 'voided' }, expectCount: 1 },
    });
    const res = await keyCall(['passes:write'], body(personal.id), null);
    const unknown = await keyCall(['passes:write'], body('no-such-org'), null);
    expect(res.status).toBeGreaterThanOrEqual(400);
    const [a, b] = [await res.json(), await unknown.json()];
    const bare = ({ requestId: _id, ...rest }: Record<string, unknown>) => rest;
    expect(bare(a as Record<string, unknown>)).toEqual(bare(b as Record<string, unknown>));
  });

  it('a person session above 25 passes signs in again; 25 or fewer start without it', async () => {
    const c = await v.connection();
    await voided(c);
    const stale = v.kit.clock.now() - (STEP_UP_SECONDS + 60) * 1000;
    const user = await makeUser(v.kit.fx);
    await grantKitMembership(v.kit, v.kit.org.id, user.id, ['org_admin']);
    const session = await makeSession(v.kit.fx, { userId: user.id, authTime: stale });
    const headers = { ...session.headers, origin: ORIGIN };
    const over = await call(headers, startBody(c, 26));
    expect(over.status).toBe(403);
    expect(((await over.json()) as { code: string }).code).toBe('STEP_UP_REQUIRED');
    expect(await count('SELECT COUNT(*) n FROM pass_bulk_locks')).toBe(0);
    expect((await call(headers, startBody(c, 1))).status).toBe(202);
  });
});
