// D10c-01: the real sweep against real rows. Nothing here mocks reconcile or picks a request key.
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { all, first, run } from '../../platform/db.ts';
import { sha256Hex } from '../../platform/ids.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { jobCtxOf } from '../delivery/delivery-test-fixtures.ts';
import {
  claimWalletOperation,
  completeWalletOperation,
  getWalletInstanceById,
  newWalletClaimHandle,
} from './instance.ts';
import { fixture } from './instance-test-fixtures.ts';
import { reconcileWalletInstance } from './lifecycle.ts';
import { setWalletProvidersEnabledForTest } from './provider-policy.ts';
import { readWalletHealthRows } from './repo-health.ts';
import { listStrandedRevokes } from './repo-revoke-retry.ts';
import { MAX_REVOKE_RETRIES, sweepStrandedRevokes } from './revoke-retry.ts';

const H = 3_600_000;
const fetchSpy = vi.fn(() => Promise.reject(new Error('the sweep sends nothing itself')));
beforeAll(() => setWalletProvidersEnabledForTest(true));
beforeEach(() => {
  vi.stubGlobal('fetch', fetchSpy);
});
afterEach(() => {
  expect(fetchSpy).not.toHaveBeenCalled();
  fetchSpy.mockClear();
  vi.unstubAllGlobals();
});

type Fixture = Awaited<ReturnType<typeof fixture>>;
const jobCtx = (f: Fixture) => jobCtxOf(f.kit);

/** The tests share one database, so each one looks only at its own org's logs and its own instance. */
function sweeper(f: Fixture) {
  const logs: { level: string; code: unknown }[] = [];
  const log = (level: string) => (_event: string, fields?: Record<string, unknown>) => {
    if (fields?.orgId === f.pass.orgId) logs.push({ level, code: fields?.code });
  };
  const base = jobCtx(f);
  const ctx = {
    ...base,
    log: { ...base.log, info: log('info'), warn: log('warn'), error: log('error') },
  } as ServiceContext;
  return { ctx, logs, sweep: () => sweepStrandedRevokes(ctx) };
}

async function listed(db: D1Database, now: number, instanceId: string) {
  return (await listStrandedRevokes(db, now, 100)).filter((r) => r.instanceId === instanceId);
}

async function revokeOps(f: Fixture, instanceId: string) {
  return all<{ id: string; version: number; state: string; requestHash: string }>(
    f.kit.env.DB,
    `SELECT id, version, state, request_hash AS requestHash FROM wallet_provider_instance_operations
    WHERE instance_id = ? AND kind = 'revoke' ORDER BY version`,
    [instanceId],
  );
}

async function desired(f: Fixture, instanceId: string) {
  const instance = await getWalletInstanceById(f.kit.env.DB, { ...f.scope, instanceId });
  const op = await first<{ version: number }>(
    f.kit.env.DB,
    'SELECT version FROM wallet_provider_instance_operations WHERE id = ?',
    [instance?.desiredOperationId ?? ''],
  );
  if (!instance || !op) throw new Error('missing desired operation');
  return { ...f.scope, instanceId, version: op.version };
}

/** Runs the desired operation once and fails it for good. */
async function fail(f: Fixture, instanceId: string) {
  const op = await desired(f, instanceId);
  const now = f.kit.clock.now();
  const claim = { ...op, claimHandle: newWalletClaimHandle(), now };
  const ctx = jobCtxOf(f.kit);
  expect(await claimWalletOperation(ctx, claim)).toBe('claimed');
  expect(
    await completeWalletOperation(ctx, {
      ...claim,
      result: { kind: 'failure', reason: 'rejected', retryable: false },
    } as never),
  ).toBe('failed');
}

/** An issued pass is voided and its revoke fails for good at t0. */
async function stranded() {
  const f = await fixture();
  const db = f.kit.env.DB;
  const upsert = await f.create();
  await run(
    db,
    "UPDATE wallet_provider_instance_operations SET state = 'succeeded', completed_at = ? WHERE id = ?",
    [f.kit.clock.now(), upsert.id],
  );
  await run(
    db,
    "UPDATE passes SET status = 'voided', lifecycle_generation = lifecycle_generation + 1 WHERE id = ?",
    [f.pass.id],
  );
  const instance = await getWalletInstanceById(db, { ...f.scope, instanceId: upsert.instanceId });
  if (!instance) throw new Error('missing instance');
  expect(await reconcileWalletInstance(jobCtx(f), instance)).toBe('scheduled');
  await fail(f, upsert.instanceId);
  return { f, db, instanceId: upsert.instanceId, t0: f.kit.clock.now() };
}

describe('stranded revoke sweep', () => {
  it.each([
    [1, 'retry', 3_600_000],
    [8, 'failed', null],
  ] as const)('a rate-limited revoke at attempt %i ends %s', async (attempts, expected, wait) => {
    const { f, db, instanceId } = await stranded();
    const op = await first<{ id: string }>(
      db,
      "SELECT id FROM wallet_provider_instance_operations WHERE instance_id = ? AND kind = 'revoke' ORDER BY version DESC LIMIT 1",
      [instanceId],
    );
    await run(
      db,
      "UPDATE wallet_provider_instance_operations SET state = 'retry', attempts = ?, completed_at = NULL WHERE id = ?",
      [attempts - 1, op?.id ?? ''],
    );
    const target = { ...(await desired(f, instanceId)), claimHandle: newWalletClaimHandle() };
    const ctx = jobCtxOf(f.kit);
    const now = f.kit.clock.now();
    expect(await claimWalletOperation(ctx, { ...target, now })).toBe('claimed');
    expect(
      await completeWalletOperation(ctx, {
        ...target,
        now,
        result: {
          kind: 'failure',
          reason: 'rate_limited',
          retryable: true,
          retryAfterMs: 3_600_000,
        },
      } as never),
    ).toBe(expected);
    const row = await first<{ state: string; next: number | null }>(
      db,
      'SELECT state, next_attempt_at AS next FROM wallet_provider_instance_operations WHERE id = ?',
      [op?.id ?? ''],
    );
    expect(row).toEqual({ state: expected, next: wait === null ? null : now + wait });
  });

  it('skips a revoke while its credential is rate limited and spends no round', async () => {
    const { f, db, instanceId, t0 } = await stranded();
    const account = (await first<{ id: string; source: string | null }>(
      db,
      `SELECT a.id, a.credential_source_id AS source FROM wallet_provider_accounts a
      JOIN wallet_provider_instances i ON i.account_id = a.id WHERE i.id = ?`,
      [instanceId],
    )) ?? { id: '', source: null };
    for (const name of [
      'wallet_enrolments_source_guard',
      'wallet_enrolments_switch_off',
      'wallet_enrolments_step',
    ])
      await run(db, `DROP TRIGGER IF EXISTS ${name}`);
    await run(
      db,
      `INSERT INTO wallet_credentials (id, scope, org_id, mode, provider, identity_hash, identity_hint,
      created_at, updated_at) VALUES ('breaker-credential', 'org', ?, 'test', ?, ?, 'abcd', 1, 1)`,
      [f.pass.orgId, f.scope.provider, await sha256Hex('breaker-credential')],
    );
    await run(
      db,
      `UPDATE wallet_provider_accounts SET credential_source_id = 'breaker-credential'
      WHERE id = (SELECT account_id FROM wallet_provider_instances WHERE id = ?)`,
      [instanceId],
    );
    await run(db, 'UPDATE wallet_provider_instances SET rate_limited_until = ? WHERE id = ?', [
      t0 + 2 * H,
      instanceId,
    ]);
    const s = sweeper(f);
    f.kit.clock.set(t0 + H);
    expect(await listed(db, t0 + H, instanceId)).toHaveLength(0);
    await s.sweep();
    expect(await revokeOps(f, instanceId)).toHaveLength(1);

    f.kit.clock.set(t0 + 2 * H);
    expect(await listed(db, t0 + 2 * H, instanceId)).toHaveLength(1);
    // The breaker has expired; put the account back on its fixture credential so the revoke can be built.
    await run(db, 'UPDATE wallet_provider_accounts SET credential_source_id = ? WHERE id = ?', [
      account.source,
      account.id,
    ]);
    await s.sweep();
    expect((await revokeOps(f, instanceId)).map((o) => o.state)).toEqual(['failed', 'pending']);
    // The held sweep did not burn the first daily round.
    expect(s.logs).toEqual([{ level: 'info', code: 'WALLET_REVOKE_RETRIED' }]);
  });

  it('re-sends a failed revoke as a new operation when due, once per round', async () => {
    const { f, instanceId, t0 } = await stranded();
    const s = sweeper(f);
    f.kit.clock.set(t0 + H - 1);
    await s.sweep();
    expect(await revokeOps(f, instanceId)).toHaveLength(1);

    f.kit.clock.set(t0 + H);
    await Promise.all([s.sweep(), s.sweep()]);
    await s.sweep();
    const ops = await revokeOps(f, instanceId);
    expect(ops.map((o) => o.state)).toEqual(['failed', 'pending']);
    expect(ops[1]?.version).toBeGreaterThan(ops[0]?.version ?? 0);
    expect(ops[1]?.requestHash).not.toBe(ops[0]?.requestHash);
    expect(s.logs).toEqual([{ level: 'info', code: 'WALLET_REVOKE_RETRIED' }]);

    // The new revoke fails too: the next round waits 6 hours from the last one.
    await fail(f, instanceId);
    f.kit.clock.set(t0 + 7 * H - 1);
    await s.sweep();
    expect(await revokeOps(f, instanceId)).toHaveLength(2);
    f.kit.clock.set(t0 + 7 * H);
    await s.sweep();
    expect((await revokeOps(f, instanceId)).map((o) => o.state)).toEqual([
      'failed',
      'failed',
      'pending',
    ]);
  });

  it('dedupes the same round even when two callers reach the grant', async () => {
    const { f, db, instanceId } = await stranded();
    const instance = await getWalletInstanceById(db, { ...f.scope, instanceId });
    if (!instance) throw new Error('missing instance');
    const results = await Promise.all([
      reconcileWalletInstance(jobCtx(f), instance, undefined, false, undefined, 1),
      reconcileWalletInstance(jobCtx(f), instance, undefined, false, undefined, 1),
    ]);
    expect(results).toContain('scheduled');
    expect(await revokeOps(f, instanceId)).toHaveLength(2);
  });

  it('moves an erroring row to its next time instead of retrying it every minute', async () => {
    const { f, db, instanceId, t0 } = await stranded();
    const s = sweeper(f);
    s.ctx.ids = {
      ...s.ctx.ids,
      id: () => {
        throw new Error('id source down');
      },
    };
    f.kit.clock.set(t0 + H);
    await s.sweep();
    expect(s.logs).toEqual([{ level: 'error', code: 'WALLET_REVOKE_RETRY_FAILED' }]);
    expect(await revokeOps(f, instanceId)).toHaveLength(1);
    expect(await listed(db, t0 + H + 60_000, instanceId)).toEqual([]);
    const due = await listed(db, t0 + 7 * H, instanceId);
    expect(due.map((r) => [r.instanceId, r.attempts])).toEqual([[instanceId, 1]]);
  });

  it('does not revoke a pass that is active again; it sends the update instead', async () => {
    const { f, db, instanceId, t0 } = await stranded();
    await run(
      db,
      "UPDATE passes SET status = 'active', lifecycle_generation = lifecycle_generation + 1 WHERE id = ?",
      [f.pass.id],
    );
    const s = sweeper(f);
    f.kit.clock.set(t0 + H);
    await s.sweep();
    expect(await revokeOps(f, instanceId)).toHaveLength(1);
    const instance = await getWalletInstanceById(db, { ...f.scope, instanceId });
    expect(instance?.lifecycle).toBe('active');
    expect(await listed(db, t0 + 1000 * H, instanceId)).toEqual([]);
  });

  it('stops after the last daily round, logs once and stays on the health view', async () => {
    const { f, db, instanceId, t0 } = await stranded();
    const [row] = await listed(db, t0 + H, instanceId);
    const generation = row?.generation;
    await run(
      db,
      'INSERT INTO wallet_revoke_retries (instance_id, lifecycle_generation, attempts, next_at) VALUES (?, ?, ?, ?)',
      [instanceId, generation ?? 0, MAX_REVOKE_RETRIES, t0 + 40 * 24 * H],
    );
    const s = sweeper(f);
    f.kit.clock.set(t0 + 40 * 24 * H);
    await s.sweep();
    await s.sweep();
    expect(s.logs).toEqual([{ level: 'error', code: 'WALLET_REVOKE_ABANDONED' }]);
    expect(await revokeOps(f, instanceId)).toHaveLength(1);
    f.kit.clock.set(t0 + 100 * 24 * H);
    await s.sweep();
    expect(s.logs).toHaveLength(1);
    const health = await readWalletHealthRows(db, f.pass.orgId, f.pass.mode, t0 + 100 * 24 * H);
    expect(health.find((r) => r.provider === 'samsung')?.failed24h).toBe(1);
  });
});
