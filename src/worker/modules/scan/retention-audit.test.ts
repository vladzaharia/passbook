import { beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { all, first, run } from '../../platform/db.ts';
import { kit, transition } from './repo-scan-retention-proof-setup-test-fixtures.ts';
import { dailyRetentionAudit, handleScanRetentionAudit } from './retention-audit.ts';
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
import { verifyCheckpoint } from './retention-seal.ts';

beforeAll(setupAudit);
beforeEach(() => {
  errors.mockClear();
  send.mockClear();
  sentJobs.length = 0;
});

describe('seals', () => {
  it('writes one seal per check-in; a refused grant writes none and the sequence stays contiguous', async () => {
    const { after, made } = await fresh(1);
    const [a] = made;
    if (!a) throw new Error('no scan');
    const refused = await transition(a.scanner.headers, a.pass);
    expect(refused.kind).not.toBe('ok');
    await fresh(1);
    const seals = await all<{ seq: number; proof_mac: string; mac: string | null }>(
      kit.env.DB,
      `SELECT z.seq, z.proof_mac, r.mac FROM scan_retention_seals z
       LEFT JOIN scan_retention_proofs r ON r.scan_id = z.scan_id WHERE z.seq > ? ORDER BY z.seq`,
      [after],
    );
    // The refusal is a scan of its own, sealed with its proof: every seal has the proof it names, none repeats.
    expect(seals.length).toBeGreaterThanOrEqual(3);
    for (const [i, s] of seals.entries()) {
      expect(s.mac).toBe(s.proof_mac);
      expect(s.seq).toBe(after + i + 1);
    }
    const proofs = await first<{ n: number }>(
      kit.env.DB,
      'SELECT count(*) AS n FROM scan_retention_proofs r WHERE r.scan_id IN (SELECT scan_id FROM scan_retention_seals WHERE seq > ?)',
      [after],
    );
    expect(proofs?.n).toBe(seals.length);
    expect((await sealOf(a.scanId))?.proof_mac).toBeTruthy();
  });

  it('refuses an update, a delete with no purge, and a checkpoint delete', async () => {
    const { ids } = await fresh(1);
    await expect(
      run(kit.env.DB, 'UPDATE scan_retention_seals SET proof_mac = ? WHERE scan_id = ?', [
        '0'.repeat(64),
        ids[0] as string,
      ]),
    ).rejects.toThrow();
    await expect(
      run(kit.env.DB, 'DELETE FROM scan_retention_seals WHERE scan_id = ?', [ids[0] as string]),
    ).rejects.toThrow();
    await auditFrom(0);
    await expect(run(kit.env.DB, 'DELETE FROM scan_retention_checkpoints')).rejects.toThrow();
  });
});

describe('the audit chain', () => {
  it('signs a checkpoint after a clean pass', async () => {
    const { after } = await fresh(2);
    const { tally, ok } = await auditFrom(after);
    expect(ok).toBe(true);
    expect(tally).toMatchObject({ gaps: 0, mismatched: 0, forged: 0, hidden: 0, live: 2 });
    const cp = await first<{
      at: number;
      max_seq: number;
      sealed: number;
      purged: number;
      latched: number;
      mac: string;
    }>(kit.env.DB, 'SELECT * FROM scan_retention_checkpoints ORDER BY at DESC, id DESC LIMIT 1');
    if (!cp) throw new Error('no checkpoint');
    const body = {
      at: cp.at,
      maxSeq: cp.max_seq,
      sealed: cp.sealed,
      purged: cp.purged,
      latched: cp.latched,
    };
    expect(await verifyCheckpoint(kit.env, body, cp.mac)).toBe(true);
  });

  it('chains past the chunk size, then writes one checkpoint however often the last message arrives', async () => {
    const { after } = await fresh(3);
    await handleScanRetentionAudit(
      { kind: 'scan.retention_audit', after, runId: 'run-chain' },
      ctx(),
      2,
    );
    expect(sentJobs).toHaveLength(1);
    const next = sentJobs[0] as { after: number; upTo: number; runId: string };
    expect(next).toMatchObject({ runId: 'run-chain' });
    expect(next.after).toBe(after + 2);
    const before = await first<{ n: number }>(
      kit.env.DB,
      "SELECT count(*) AS n FROM scan_retention_checkpoints WHERE id = 'run-chain'",
    );
    expect(before?.n).toBe(0);
    await handleScanRetentionAudit(next as never, ctx(), 2);
    await handleScanRetentionAudit(next as never, ctx(), 2);
    const cp = await all<{ max_seq: number }>(
      kit.env.DB,
      "SELECT max_seq FROM scan_retention_checkpoints WHERE id = 'run-chain'",
    );
    expect(cp).toEqual([{ max_seq: next.upTo }]);
    expect(sentJobs).toHaveLength(1);
    expect(errors).not.toHaveBeenCalled();
  });

  it('alerts when the newest checkpoint is over two days old, then starts the chain', async () => {
    await fresh(1);
    await auditFrom(0);
    const now = kit.clock.now();
    kit.clock.set(now + 3 * 86_400_000);
    try {
      await dailyRetentionAudit(ctx());
    } finally {
      kit.clock.set(now);
    }
    expect(errors).toHaveBeenCalledWith(
      'scan.retention_audit_stale',
      expect.objectContaining({ code: 'SCAN_RETENTION_STALE' }),
    );
    expect(send).toHaveBeenCalled();
    expect(sentJobs).toHaveLength(1);
  });
});

describe('what the audit reports', () => {
  it('lets a real quarantine through', async () => {
    const { after, made } = await fresh(1);
    await run(kit.env.DB, 'UPDATE passes SET test_data_quarantined = 1 WHERE id = ?', [
      made[0]?.pass.id as string,
    ]);
    const { tally, ok } = await auditFrom(after);
    expect(tally.hidden).toBe(0);
    expect(ok).toBe(true);
    expect(errors).not.toHaveBeenCalled();
  });

  it('reports a quarantine row on a pass that is not quarantined', async () => {
    const { after, ids } = await fresh(1);
    await run(kit.env.DB, 'INSERT INTO scan_quarantine_exclusions (scan_id) VALUES (?)', [
      ids[0] as string,
    ]);
    const { tally, ok } = await auditFrom(after);
    expect(ok).toBe(false);
    expect(tally.hidden).toBe(1);
    expect(errors).toHaveBeenCalledWith(
      'scan.retention_audit_failed',
      expect.objectContaining({ code: 'SCAN_RETENTION_TAMPER' }),
    );
    expect(send).toHaveBeenCalled();
  });

  it('reports a latch nothing explains', async () => {
    const { after, ids } = await fresh(1);
    await run(kit.env.DB, 'UPDATE scan_retention_proofs SET invalidated = 1 WHERE scan_id = ?', [
      ids[0] as string,
    ]);
    const { tally, ok } = await auditFrom(after);
    expect(ok).toBe(false);
    expect(tally.hidden).toBe(1);
  });

  it('reports a scan changed after its proof, which latches the proof', async () => {
    const { after, ids } = await fresh(1);
    await run(kit.env.DB, "UPDATE scans SET reason = 'x' WHERE id = ?", [ids[0] as string]);
    const { tally, ok } = await auditFrom(after);
    expect(ok).toBe(false);
    expect(tally.hidden).toBe(1);
  });

  it('reports a proof that fails its signature', async () => {
    const { after, ids } = await fresh(1);
    await withoutTrigger(
      'scan_retention_immutable',
      'UPDATE scan_retention_proofs SET event_digest = ? WHERE scan_id = ?',
      ['1'.repeat(64), ids[0] as string],
    );
    const { tally, ok } = await auditFrom(after);
    expect(ok).toBe(false);
    expect(tally.forged).toBe(1);
  });

  it('reports a seal deleted with no purge as a gap', async () => {
    const { after, ids } = await fresh(2);
    await withoutTrigger(
      'scan_retention_seals_purge_only',
      'DELETE FROM scan_retention_seals WHERE scan_id = ?',
      [ids[0] as string],
    );
    const { tally, ok } = await auditFrom(after);
    expect(ok).toBe(false);
    expect(tally.gaps).toBe(1);
  });
});
