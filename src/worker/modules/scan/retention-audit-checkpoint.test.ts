import { beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { first, run } from '../../platform/db.ts';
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
      `INSERT INTO scan_retention_checkpoints (id, at, max_seq, purge_n, sealed, prior, orphans, findings, flagged, mac)
       VALUES ('forged-cp', ?, ?, 0, 0, 0, 0, 0, '[]', ?)`,
      [kit.clock.now() + 2 * DAY, max + 100, 'f'.repeat(64)],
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
    const purge = await first<{ id: string }>(
      kit.env.DB,
      'SELECT id FROM scan_retention_purges ORDER BY n DESC LIMIT 1',
    );
    expect(await sealOf(ids[0] as string)).toBeNull();
    expect((await auditFrom(after)).ok).toBe(true);
    const next = await fresh(1, 'test');
    const seal = await sealOf(next.ids[0] as string);
    if (!seal || !purge) throw new Error('no seal');
    // The delete trigger takes any purged row of a purge in the seal's org and mode, an old one included.
    await run(kit.env.DB, 'INSERT INTO scan_retention_purged (seq, purge_id) VALUES (?, ?)', [
      seal.seq,
      purge.id,
    ]);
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
