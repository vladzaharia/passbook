import { describe, expect, it } from 'vitest';
import { run } from '../../platform/db.ts';
import { jobCtxOf } from '../delivery/delivery-test-fixtures.ts';
import {
  claimWalletOperation,
  completeWalletOperation,
  newWalletClaimHandle,
  type WalletOperation,
} from './instance.ts';
import { fixture, reference } from './instance-test-fixtures.ts';
import { queueWalletOperation } from './queue-test-fixtures.ts';
import { readWalletHealthRows } from './repo-health.ts';
import { listStrandedRevokes } from './revoke-retry-repo.ts';
import { walletJobCtx } from './wallet-job-ctx-test-fixtures.ts';

const H = 3_600_000;

describe('stranded revokes', () => {
  it('lists a failed revoke after its backoff, and a re-requested revoke can succeed', async () => {
    const f = await fixture();
    const db = f.kit.env.DB;
    const t0 = f.kit.clock.now();
    const jobCtx = { ...walletJobCtx(db), clock: f.kit.clock };
    const upsert = await f.create();
    await run(
      db,
      "UPDATE wallet_provider_instance_operations SET state = 'succeeded', completed_at = ? WHERE id = ?",
      [t0, upsert.id],
    );
    const ids = async (now: number) =>
      (await listStrandedRevokes(db, now, 10)).map((r) => r.instanceId);
    const request = (previous: WalletOperation, now: number) => {
      f.kit.clock.set(now);
      return queueWalletOperation(jobCtx, {
        ...previous,
        kind: 'revoke',
        expectedVersion: previous.version,
        projectionReleaseId: previous.projectionReleaseId,
        requestKey: f.kit.ctx.ids.token(32),
        newId: () => crypto.randomUUID(),
        now,
      });
    };
    const run1 = async (op: WalletOperation, now: number, result: object) => {
      f.kit.clock.set(now);
      const claim = { ...reference(op), claimHandle: newWalletClaimHandle(), now };
      expect(await claimWalletOperation(jobCtx, claim)).toBe('claimed');
      return completeWalletOperation(jobCtxOf(f.kit), { ...claim, result } as never);
    };
    const limited = await request(upsert, t0);
    if (!limited) throw new Error('revoke not queued');
    // A 429 is retried with the provider's delay, not failed.
    expect(
      await run1(limited, t0, {
        kind: 'failure',
        reason: 'rate_limited',
        retryable: true,
        httpStatus: 429,
        retryAfterMs: 120_000,
      }),
    ).toBe('retry');
    const first = limited;
    const retryAt = t0 + 5 * 60_000;
    expect(await ids(t0 + 1000 * H)).toEqual([]);
    expect(
      await run1(first, retryAt, { kind: 'failure', reason: 'rejected', retryable: false }),
    ).toBe('failed');
    // A stuck revoke stays on the health view long after the 24 hour window.
    const health = await readWalletHealthRows(db, f.pass.orgId, f.pass.mode, t0 + 100 * H);
    expect(health.find((r) => r.provider === 'samsung')?.failed24h).toBe(1);
    expect(await ids(retryAt + H - 1)).toEqual([]);
    expect(await ids(retryAt + H)).toEqual([first.instanceId]);

    // The sweep asks again; the second revoke fails too, so the wait is 6 hours.
    const second = await request(first, retryAt + H);
    if (!second) throw new Error('failed revoke was not re-requested');
    expect(
      await run1(second, t0 + H, { kind: 'failure', reason: 'rejected', retryable: false }),
    ).toBe('failed');
    expect(await ids(t0 + H + 6 * H - 1)).toEqual([]);
    expect(await ids(t0 + 7 * H)).toEqual([first.instanceId]);

    const third = await request(second, t0 + 7 * H);
    if (!third) throw new Error('failed revoke was not re-requested');
    expect(await run1(third, t0 + 7 * H, { kind: 'success' })).toBe('succeeded');
    expect(await ids(t0 + 1000 * H)).toEqual([]);
  });
});
