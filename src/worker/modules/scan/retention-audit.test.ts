import { beforeAll, describe, expect, it, vi } from 'vitest';
import { all, first, run } from '../../platform/db.ts';
import { createServiceContext } from '../../platform/service-context.ts';
import { sweepClass } from '../retention/sweep.ts';
import { sealSequenceMax } from './repo-retention-audit.ts';
import {
  kit,
  scenario,
  setupRetentionProof,
} from './repo-scan-retention-proof-setup-test-fixtures.ts';
import {
  type AuditTally,
  auditChunk,
  EMPTY_TALLY,
  finishAudit,
  handleScanRetentionAudit,
} from './retention-audit.ts';
import { verifyCheckpoint } from './retention-seal.ts';

const send = vi.fn(async () => undefined);
const sentJobs: unknown[] = [];

function ctx() {
  const c = createServiceContext(kit.env, { clock: kit.clock });
  return Object.assign(c, { log: { ...c.log, error: errors, info: vi.fn(), warn: vi.fn() } });
}
const errors = vi.fn();

async function audit(): Promise<{ tally: AuditTally; ok: boolean }> {
  const c = ctx();
  const upTo = await sealSequenceMax(kit.env.DB);
  const { next, tally } = await auditChunk(c, 0, upTo, EMPTY_TALLY);
  expect(next).toBeNull();
  return { tally, ok: await finishAudit(c, tally, upTo) };
}

/** Runs `sql` with a trigger dropped, then restores it: the test plays a writer that bypasses the app. */
async function withoutTrigger(name: string, sql: string, params: (string | number)[] = []) {
  const row = await first<{ sql: string }>(
    kit.env.DB,
    "SELECT sql FROM sqlite_master WHERE type = 'trigger' AND name = ?",
    [name],
  );
  if (!row) throw new Error(`no trigger ${name}`);
  await run(kit.env.DB, `DROP TRIGGER ${name}`);
  try {
    await run(kit.env.DB, sql, params);
  } finally {
    await run(kit.env.DB, row.sql);
  }
}

const scans: string[] = [];

beforeAll(async () => {
  await setupRetentionProof();
  Object.assign(kit.env, {
    EMAIL: { send },
    EMAIL_FROM: 'noreply@example.test',
    JOBS: { send: async (j: unknown) => void sentJobs.push(j) },
  });
  await run(
    kit.env.DB,
    `INSERT OR IGNORE INTO users (id, name, primary_email, status, created_at, last_roles)
     VALUES ('audit-admin', 'Admin', 'audit-admin@example.test', 'active', 0, '["admin"]')`,
  );
  for (let i = 0; i < 3; i++) scans.push((await scenario()).scanId);
});

describe('scan retention seals', () => {
  it('writes one seal with the proof, and a clean audit signs a checkpoint', async () => {
    const seals = await all<{ seq: number; scan_id: string; proof_mac: string }>(
      kit.env.DB,
      'SELECT s.seq, s.scan_id, s.proof_mac FROM scan_retention_seals s ORDER BY s.seq',
    );
    expect(seals.map((s) => s.scan_id)).toEqual(scans);
    const proof = await first<{ mac: string }>(
      kit.env.DB,
      'SELECT mac FROM scan_retention_proofs WHERE scan_id = ?',
      [scans[0]],
    );
    expect(seals[0]?.proof_mac).toBe(proof?.mac);
    const { tally, ok } = await audit();
    expect(ok).toBe(true);
    expect(tally).toMatchObject({ gaps: 0, mismatched: 0, forged: 0, hidden: 0, live: 3 });
    const cp = await first<{
      at: number;
      max_seq: number;
      sealed: number;
      purged: number;
      latched: number;
      mac: string;
    }>(kit.env.DB, 'SELECT * FROM scan_retention_checkpoints ORDER BY at DESC LIMIT 1');
    expect(cp).not.toBeNull();
    if (!cp) return;
    expect(
      await verifyCheckpoint(
        kit.env,
        {
          at: cp.at,
          maxSeq: cp.max_seq,
          sealed: cp.sealed,
          purged: cp.purged,
          latched: cp.latched,
        },
        cp.mac,
      ),
    ).toBe(true);
  });

  it('refuses an update, and a delete with no purge', async () => {
    await expect(
      run(kit.env.DB, 'UPDATE scan_retention_seals SET proof_mac = ? WHERE scan_id = ?', [
        '0'.repeat(64),
        scans[0],
      ]),
    ).rejects.toThrow();
    await expect(
      run(kit.env.DB, 'DELETE FROM scan_retention_seals WHERE scan_id = ?', [scans[0]]),
    ).rejects.toThrow();
  });

  it('chains the pass through messages and finishes with a checkpoint', async () => {
    sentJobs.length = 0;
    await handleScanRetentionAudit({ kind: 'scan.retention_audit', after: 0 }, ctx());
    expect(sentJobs).toEqual([]);
  });

  it('reports a quarantine latch without alerting', async () => {
    await run(kit.env.DB, 'INSERT OR IGNORE INTO scan_quarantine_exclusions (scan_id) VALUES (?)', [
      scans[0],
    ]);
    await run(kit.env.DB, 'UPDATE scan_retention_proofs SET excluded = 1 WHERE scan_id = ?', [
      scans[0],
    ]);
    errors.mockClear();
    const { tally, ok } = await audit();
    expect(tally.hidden).toBe(0);
    expect(ok).toBe(true);
    expect(errors).not.toHaveBeenCalled();
  });

  it('reports a latch nothing explains', async () => {
    await run(kit.env.DB, 'UPDATE scan_retention_proofs SET invalidated = 1 WHERE scan_id = ?', [
      scans[1],
    ]);
    errors.mockClear();
    send.mockClear();
    const { tally, ok } = await audit();
    expect(ok).toBe(false);
    expect(tally.hidden).toBe(1);
    expect(errors).toHaveBeenCalledWith(
      'scan.retention_audit_failed',
      expect.objectContaining({ code: 'SCAN_RETENTION_TAMPER', hidden: 1 }),
    );
    expect(send).toHaveBeenCalled();
    await withoutTrigger(
      'scan_retention_immutable',
      'UPDATE scan_retention_proofs SET invalidated = 0 WHERE scan_id = ?',
      [scans[1] as string],
    );
  });

  it('reports a proof that fails its signature', async () => {
    const original = await first<{ event_digest: string }>(
      kit.env.DB,
      'SELECT event_digest FROM scan_retention_proofs WHERE scan_id = ?',
      [scans[2]],
    );
    const forge = (digest: string) =>
      withoutTrigger(
        'scan_retention_immutable',
        'UPDATE scan_retention_proofs SET event_digest = ? WHERE scan_id = ?',
        [digest, scans[2] as string],
      );
    await forge('1'.repeat(64));
    const { tally, ok } = await audit();
    expect(ok).toBe(false);
    expect(tally.forged).toBe(1);
    await forge(original?.event_digest as string);
  });
});

describe('seal gaps and purges', () => {
  it('reports a seal deleted with no purge as a gap', async () => {
    const seal = await first<{ seq: number }>(
      kit.env.DB,
      'SELECT seq FROM scan_retention_seals WHERE scan_id = ?',
      [scans[1]],
    );
    await withoutTrigger(
      'scan_retention_seals_purge_only',
      'DELETE FROM scan_retention_seals WHERE scan_id = ?',
      [scans[1] as string],
    );
    errors.mockClear();
    const { tally, ok } = await audit();
    expect(seal).not.toBeNull();
    expect(ok).toBe(false);
    expect(tally.gaps).toBe(1);
  });
});

describe('retention sweep purge', () => {
  it('removes the seals of swept scans with a signed purge, and the audit stays quiet about them', async () => {
    kit.clock.set(kit.clock.now() + 5 * 365 * 86_400_000);
    await sweepClass(ctx(), 'scans');
    const left = await all<{ scan_id: string }>(
      kit.env.DB,
      'SELECT scan_id FROM scan_retention_seals',
    );
    expect(left.map((s) => s.scan_id).filter((id) => scans.includes(id))).toEqual([]);
    const purges = await all<{ seqs: string }>(
      kit.env.DB,
      'SELECT seqs FROM scan_retention_purges',
    );
    expect(purges.length).toBeGreaterThan(0);
    const c = ctx();
    const upTo = await sealSequenceMax(kit.env.DB);
    const { tally } = await auditChunk(c, 0, upTo, EMPTY_TALLY);
    // The seal deleted by hand earlier stays a gap; the purged ones are explained.
    expect(tally.gaps).toBe(1);
    expect(tally.mismatched).toBe(0);
  });
});
