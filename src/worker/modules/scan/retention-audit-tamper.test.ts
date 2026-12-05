import { beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { first, run } from '../../platform/db.ts';
import { purgeTestScans } from '../retention/seal-purge.ts';
import { kit } from './repo-scan-retention-proof-setup-test-fixtures.ts';
import {
  auditFrom,
  ctx,
  errors,
  fresh,
  sealOf,
  setupAudit,
  withoutTrigger,
} from './retention-audit-test-fixtures.ts';

beforeAll(setupAudit);
beforeEach(() => errors.mockClear());

const newestPurge = () =>
  first<{ id: string; n: number }>(
    kit.env.DB,
    'SELECT id, n FROM scan_retention_purges ORDER BY n DESC LIMIT 1',
  );

const must = <T>(v: T | null | undefined): T => {
  if (v === null || v === undefined) throw new Error('missing row');
  return v;
};

describe('an insert that would replace a row', () => {
  it('is refused on every table, so a conflict cannot delete a row past its delete trigger', async () => {
    const { after, ids } = await fresh(2, 'test');
    const [a, b] = [must(await sealOf(ids[0] as string)), must(await sealOf(ids[1] as string))];
    const replace = (sql: string, params: (string | number)[]) =>
      expect(run(kit.env.DB, sql, params)).rejects.toThrow(/append only/);
    await replace(
      'INSERT OR REPLACE INTO scan_retention_seals (seq, scan_id, org_id, mode, proof_mac) VALUES (?, ?, ?, ?, ?)',
      [a.seq, ids[1] as string, b.org_id, b.mode, b.proof_mac],
    );
    expect(await sealOf(ids[0] as string)).toMatchObject({ seq: a.seq });
    expect(await sealOf(ids[1] as string)).toMatchObject({ seq: b.seq });
    expect((await auditFrom(after)).ok).toBe(true);
    await purgeTestScans(ctx(), kit.clock.now() + 1);
    const purge = must(await newestPurge());
    await replace(
      `INSERT OR REPLACE INTO scan_retention_purges (n, id, org_id, mode, cutoff, seqs, receipt_id, mac)
       SELECT n, 'other', org_id, mode, cutoff, '[]', receipt_id, mac FROM scan_retention_purges WHERE id = ?`,
      [purge.id],
    );
    await replace(
      `INSERT OR REPLACE INTO scan_retention_purged (seq, purge_id, n, h)
       SELECT seq, purge_id, n, ? FROM scan_retention_purged WHERE n = ? LIMIT 1`,
      ['0'.repeat(64), purge.n],
    );
    const cp = must(
      await first<{ id: string }>(kit.env.DB, 'SELECT id FROM scan_retention_checkpoints LIMIT 1'),
    );
    await replace(
      `INSERT OR REPLACE INTO scan_retention_checkpoints
       SELECT id, at, max_seq, purge_n, sealed, prior, orphans, findings, digest, '[]', mac
       FROM scan_retention_checkpoints WHERE id = ?`,
      [cp.id],
    );
  });

  it('that moves the top seal over a sealed one, with the counter lowered, breaks the keyed sum', async () => {
    const { after, ids } = await fresh(1);
    const victim = must(await sealOf(ids[0] as string));
    expect((await auditFrom(after)).ok).toBe(true);
    const top = await fresh(1);
    const moved = must(await sealOf(top.ids[0] as string));
    // The writer bypasses the insert guard: a REPLACE deletes both rows without the delete trigger.
    await withoutTrigger(
      'scan_retention_seals_insert_guard',
      'INSERT OR REPLACE INTO scan_retention_seals (seq, scan_id, org_id, mode, proof_mac) VALUES (?, ?, ?, ?, ?)',
      [victim.seq, top.ids[0] as string, moved.org_id, moved.mode, moved.proof_mac],
    );
    await run(
      kit.env.DB,
      "UPDATE sqlite_sequence SET seq = ? WHERE name = 'scan_retention_seals'",
      [victim.seq],
    );
    expect(await sealOf(ids[0] as string)).toBeNull();
    const { tally, ok } = await auditFrom(after);
    expect(ok).toBe(false);
    // Only the sum sees it: the count of seals and the high-water mark are as the checkpoint left them.
    expect(tally.gaps).toBe(1);
    expect((await auditFrom(after)).ok).toBe(true);
  });
});

describe('a purge replayed', () => {
  it('under a new id fails its signature, and its rows cannot name a sequence it did not sign', async () => {
    const { after } = await fresh(2, 'test');
    await purgeTestScans(ctx(), kit.clock.now() + 1);
    expect((await auditFrom(after)).ok).toBe(true);
    const purge = must(await newestPurge());
    const next = await fresh(1, 'test');
    const victim = must(await sealOf(next.ids[0] as string));
    await run(
      kit.env.DB,
      `INSERT INTO scan_retention_purges (id, org_id, mode, cutoff, seqs, receipt_id, mac)
       SELECT 'replayed', org_id, mode, cutoff, seqs, receipt_id, mac FROM scan_retention_purges WHERE id = ?`,
      [purge.id],
    );
    const copy = must(await newestPurge());
    await expect(
      run(
        kit.env.DB,
        'INSERT INTO scan_retention_purged (seq, purge_id, n, h) VALUES (?, ?, ?, ?)',
        [victim.seq, copy.id, copy.n, '0'.repeat(64)],
      ),
    ).rejects.toThrow(/append only/);
    const { tally, ok } = await auditFrom(next.after);
    expect(ok).toBe(false);
    expect(tally.mismatched).toBe(1);
  });

  it('with an extra purged row, under a purge that signed it not, reports the purge and the seal', async () => {
    const { after } = await fresh(2, 'test');
    expect((await auditFrom(after)).ok).toBe(true);
    await purgeTestScans(ctx(), kit.clock.now() + 1);
    const purge = must(await newestPurge());
    const next = await fresh(1, 'test');
    const victim = must(await sealOf(next.ids[0] as string));
    await withoutTrigger(
      'scan_retention_purged_insert_guard',
      'INSERT INTO scan_retention_purged (seq, purge_id, n, h) VALUES (?, ?, ?, ?)',
      [victim.seq, purge.id, purge.n, '0'.repeat(64)],
    );
    await run(kit.env.DB, 'DELETE FROM scan_retention_seals WHERE seq = ?', [victim.seq]);
    const signed = must(
      await first<{ k: number }>(
        kit.env.DB,
        'SELECT json_array_length(seqs) AS k FROM scan_retention_purges WHERE id = ?',
        [purge.id],
      ),
    );
    const { tally, ok } = await auditFrom(after);
    expect(ok).toBe(false);
    // The purge no longer explains the seals it signed, and nothing explains the victim's.
    expect(tally.gaps).toBe(signed.k + 1);
    expect(tally.mismatched).toBeGreaterThanOrEqual(1);
  });
});
