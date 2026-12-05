import { beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { CRON_HOOKS, DAILY_CRON } from '../../jobs/cron.ts';
import { isKeyEnvName } from '../../platform/crypto.ts';
import { first, run } from '../../platform/db.ts';
import { createServiceContext } from '../../platform/service-context.ts';
import { purgeTestScans } from '../retention/seal-purge.ts';
import { sealSequenceMax } from './repo-retention-audit.ts';
import { kit } from './repo-scan-retention-proof-setup-test-fixtures.ts';
import { dailyRetentionAudit } from './retention-audit.ts';
import { verifiedCheckpoint } from './retention-audit-finish.ts';
import {
  auditFrom,
  ctx,
  errors,
  fresh,
  sealOf,
  send,
  sentJobs,
  setupAudit,
  withoutTrigger,
} from './retention-audit-test-fixtures.ts';

const DAY = 86_400_000;

beforeAll(setupAudit);
beforeEach(() => {
  errors.mockClear();
  send.mockClear();
  sentJobs.length = 0;
});

const stale = () => errors.mock.calls.some(([event]) => event === 'scan.retention_audit_stale');

/** Moves the clock forward only: a checkpoint dated after the clock is not trusted. */
const advance = (ms: number) => kit.clock.set(kit.clock.now() + ms);

describe('the stale alert', () => {
  it('fires with no checkpoint at all once the oldest seal is two days old', async () => {
    expect(await verifiedCheckpoint(ctx())).toBeNull();
    await fresh(1);
    await dailyRetentionAudit(ctx());
    expect(stale()).toBe(false);
    advance(3 * DAY);
    await dailyRetentionAudit(ctx());
    expect(stale()).toBe(true);
    expect(sentJobs).toHaveLength(2);
  });

  it('ignores a checkpoint whose signature fails, however new it says it is', async () => {
    expect((await auditFrom(0)).ok).toBe(true);
    const max = await sealSequenceMax(kit.env.DB);
    await run(
      kit.env.DB,
      `INSERT INTO scan_retention_checkpoints (id, at, max_seq, purge_n, sealed, prior, orphans, findings, digest, flagged, mac)
       VALUES ('forged-cp', ?, ?, 0, 0, 0, 0, 0, ?, '[]', ?)`,
      [kit.clock.now() + 2 * DAY, max + 100, '0'.repeat(64), 'f'.repeat(64)],
    );
    advance(3 * DAY);
    await dailyRetentionAudit(ctx());
    expect(stale()).toBe(true);
    expect((await verifiedCheckpoint(ctx()))?.row.id).not.toBe('forged-cp');
  });

  it('reports a checkpoint row nobody signed once, then clears', async () => {
    const { after } = await fresh(1);
    const first = await auditFrom(after);
    expect(first.ok).toBe(false);
    expect(first.tally.mismatched).toBe(1);
    const next = await auditFrom(after);
    expect(next.ok).toBe(true);
    const failed = errors.mock.calls.filter(([event]) => event === 'scan.retention_audit_failed');
    expect(failed).toHaveLength(1);
  });
});

describe('the sequence', () => {
  it('reports a seal deleted under a purged row that an old purge never signed for', async () => {
    const { after, ids } = await fresh(2, 'test');
    await purgeTestScans(ctx(), kit.clock.now() + 1);
    const purge = await first<{ id: string; n: number }>(
      kit.env.DB,
      'SELECT id, n FROM scan_retention_purges ORDER BY n DESC LIMIT 1',
    );
    expect(await sealOf(ids[0] as string)).toBeNull();
    expect((await auditFrom(after)).ok).toBe(true);
    const next = await fresh(1, 'test');
    const seal = await sealOf(next.ids[0] as string);
    if (!seal || !purge) throw new Error('no seal');
    // The delete trigger takes any purged row of a purge in the seal's org and mode, an old one included.
    await withoutTrigger(
      'scan_retention_purged_insert_guard',
      'INSERT INTO scan_retention_purged (seq, purge_id, n, h) VALUES (?, ?, ?, ?)',
      [seal.seq, purge.id, purge.n, '0'.repeat(64)],
    );
    await run(kit.env.DB, 'DELETE FROM scan_retention_seals WHERE seq = ?', [seal.seq]);
    const { tally, ok } = await auditFrom(next.after);
    expect(ok).toBe(false);
    expect(tally.gaps).toBe(1);
  });

  it('reports a purged sequence reused after the counter was lowered', async () => {
    const { after, ids } = await fresh(2, 'test');
    await purgeTestScans(ctx(), kit.clock.now() + 1);
    expect(await sealOf(ids[1] as string)).toBeNull();
    expect((await auditFrom(after)).ok).toBe(true);
    await run(
      kit.env.DB,
      "UPDATE sqlite_sequence SET seq = ? WHERE name = 'scan_retention_seals'",
      [after],
    );
    await fresh(1);
    expect(await sealSequenceMax(kit.env.DB)).toBe(after + 1);
    const { tally, ok } = await auditFrom(after);
    expect(ok).toBe(false);
    expect(tally.gaps).toBeGreaterThanOrEqual(1);
  });
});

describe('the checkpoint lookup and alerts', () => {
  it('finds the real checkpoint past a flood of unsigned rows, reports them once, then clears', async () => {
    const { after } = await fresh(1);
    // The sequence tests left the counter lowered, so this seal reuses a purged sequence: settle that first.
    await auditFrom(after);
    expect((await auditFrom(after)).ok).toBe(true);
    const real = await verifiedCheckpoint(ctx());
    if (!real) throw new Error('no checkpoint');
    const max = await sealSequenceMax(kit.env.DB);
    for (let i = 1; i <= 60; i++)
      await run(
        kit.env.DB,
        `INSERT INTO scan_retention_checkpoints (id, at, max_seq, purge_n, sealed, prior, orphans, findings, digest, flagged, mac)
         VALUES (?, ?, ?, 0, 0, ?, 0, 0, ?, '[]', ?)`,
        [`flood-${i}`, kit.clock.now(), max, real.row.prior + i, '0'.repeat(64), 'f'.repeat(64)],
      );
    expect((await verifiedCheckpoint(ctx()))?.row.id).toBe(real.row.id);
    const flooded = await auditFrom(after);
    expect(flooded.ok).toBe(false);
    expect(flooded.tally.mismatched).toBe(60);
    expect((await auditFrom(after)).ok).toBe(true);
  });

  it('reports a new kind of finding on a seal that already alerted', async () => {
    const { after, ids } = await fresh(1);
    await run(kit.env.DB, 'UPDATE scan_retention_proofs SET invalidated = 1 WHERE scan_id = ?', [
      ids[0] as string,
    ]);
    expect((await auditFrom(after)).ok).toBe(false);
    expect((await auditFrom(after)).ok).toBe(true);
    await withoutTrigger(
      'scan_retention_immutable',
      "UPDATE scan_retention_proofs SET org_id = 'elsewhere' WHERE scan_id = ?",
      [ids[0] as string],
    );
    const { tally, ok } = await auditFrom(after);
    expect(ok).toBe(false);
    expect(tally.found).toEqual(expect.arrayContaining([expect.stringMatching(/:diff$/)]));
  });

  it('alerts when the audit has no key, and starts no chain', async () => {
    const env = Object.fromEntries(Object.entries(kit.env).filter(([k]) => !isKeyEnvName(k)));
    const c = createServiceContext(env as typeof kit.env, { clock: kit.clock });
    await dailyRetentionAudit(Object.assign(c, { log: { ...c.log, error: errors } }));
    expect(errors).toHaveBeenCalledWith(
      'scan.retention_audit_key_missing',
      expect.objectContaining({ code: 'SCAN_RETENTION_KEY_MISSING' }),
    );
    expect(send).toHaveBeenCalled();
    expect(sentJobs).toHaveLength(0);
  });

  it('runs first of the daily hooks, before any hook can spend the query budget', () => {
    expect(CRON_HOOKS[DAILY_CRON]?.[0]?.name).toBe('scan.retention_audit');
  });
});
