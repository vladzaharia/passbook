import { beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { all, first, run } from '../../platform/db.ts';
import { runRows } from '../org-lifecycle/purge.ts';
import { PURGE_STEPS, type PurgeStep } from '../org-lifecycle/repo-plan.ts';
import { purgeStmts } from '../retention/repo-seal-purge.ts';
import { purgeTestScans } from '../retention/seal-purge.ts';
import { sweepClass } from '../retention/sweep.ts';
import { sealSequenceMax } from './repo-retention-audit.ts';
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
import { signPurge } from './retention-seal.ts';

beforeAll(setupAudit);
beforeEach(() => errors.mockClear());

const sealCount = async (ids: readonly string[]) =>
  (
    await first<{ n: number }>(
      kit.env.DB,
      'SELECT count(*) AS n FROM scan_retention_seals WHERE scan_id IN (SELECT value FROM json_each(?))',
      [JSON.stringify(ids)],
    )
  )?.n;

describe('a purge', () => {
  it('reports a purge whose signature fails', async () => {
    const { after, ids } = await fresh(1);
    const seal = await sealOf(ids[0] as string);
    if (!seal) throw new Error('no seal');
    await run(kit.env.DB, 'DELETE FROM scans WHERE id = ?', [ids[0] as string]);
    const stmts = purgeStmts(kit.env.DB, {
      id: 'forged-purge',
      orgId: seal.org_id,
      mode: seal.mode as 'live',
      cutoff: kit.clock.now() + 1,
      seqs: [seal.seq],
      hashes: ['0'.repeat(64)],
      scanIds: ids,
      receiptId: 'test-window:forged',
      mac: '0'.repeat(64),
      needsReceipt: false,
    });
    await kit.env.DB.batch(stmts);
    const { tally, ok } = await auditFrom(after);
    expect(ok).toBe(false);
    expect(tally).toMatchObject({ mismatched: 1, gaps: 1 });
  });

  it('accepts a signed purge a test-window delete wrote, and the audit stays quiet', async () => {
    const { after, ids } = await fresh(2, 'test');
    const deleted = await purgeTestScans(ctx(), kit.clock.now() + 1);
    expect(deleted).toBeGreaterThanOrEqual(2);
    expect(await sealCount(ids)).toBe(0);
    const purged = await all<{ seq: number }>(
      kit.env.DB,
      'SELECT seq FROM scan_retention_purged WHERE seq > ?',
      [after],
    );
    expect(purged).toHaveLength(2);
    const { tally, ok } = await auditFrom(after);
    expect(tally).toMatchObject({ gaps: 0, mismatched: 0 });
    expect(ok).toBe(true);
  });

  it('keeps a live scan moved into the test window or back in time, and reports both', async () => {
    const { after, ids } = await fresh(2);
    const [moved, aged] = ids as [string, string];
    await run(kit.env.DB, "UPDATE scans SET mode = 'test' WHERE id = ?", [moved]);
    await run(kit.env.DB, 'UPDATE scans SET at = 1 WHERE id = ?', [aged]);
    await purgeTestScans(ctx(), kit.clock.now() + 1);
    await sweepClass(ctx(), 'scans');
    expect(await sealCount(ids)).toBe(2);
    const left = await first<{ n: number }>(
      kit.env.DB,
      'SELECT count(*) AS n FROM scans WHERE id IN (?, ?)',
      [moved, aged],
    );
    expect(left?.n).toBe(2);
    const { tally, ok } = await auditFrom(after);
    expect(ok).toBe(false);
    expect(tally).toMatchObject({ hidden: 2, gaps: 0 });
  });

  it('refuses a seal delete the purge rows do not name', async () => {
    const { ids } = await fresh(1);
    const seal = await sealOf(ids[0] as string);
    await run(
      kit.env.DB,
      "INSERT INTO scan_retention_purges (id, org_id, mode, cutoff, seqs, receipt_id, mac) VALUES ('p-other', ?, ?, 0, '[]', 'r', ?)",
      [
        seal?.org_id as string,
        seal?.mode as string,
        await signPurge(kit.env, {
          id: 'p-other',
          orgId: seal?.org_id as string,
          mode: 'live',
          cutoff: 0,
          seqs: [],
          receiptId: 'r',
        }),
      ],
    );
    await expect(
      run(kit.env.DB, 'DELETE FROM scan_retention_seals WHERE scan_id = ?', [ids[0] as string]),
    ).rejects.toThrow();
  });

  it('lets the seals of a deleted org go with a signed purge once its scans are gone', async () => {
    const after = await sealSequenceMax(kit.env.DB);
    const org = 'org-in-purge';
    await run(
      kit.env.DB,
      'INSERT INTO orgs (id, slug, name, created_at, updated_at) VALUES (?, ?, ?, 1, 1)',
      [org, org, org],
    );
    const gone = [ctx().ids.ordered(), ctx().ids.ordered()];
    for (const id of gone)
      await run(
        kit.env.DB,
        "INSERT INTO scan_retention_seals (scan_id, org_id, mode, proof_mac) VALUES (?, ?, 'live', ?)",
        [id, org, 'a'.repeat(64)],
      );
    const step = PURGE_STEPS.find((p) => !Array.isArray(p) && (p as PurgeStep).table === 'scans');
    if (!step) throw new Error('no scans step');
    await runRows(ctx(), org, [step as PurgeStep]);
    expect(await sealCount(gone)).toBe(2);
    await withoutTrigger(
      'orgs_purge_needs_closed',
      "UPDATE orgs SET status = 'deleted', purge_started_at = 1 WHERE id = ?",
      [org],
    );
    await runRows(ctx(), org, [step as PurgeStep]);
    expect(await sealCount(gone)).toBe(0);
    const purge = await first<{ receipt_id: string }>(
      kit.env.DB,
      'SELECT receipt_id FROM scan_retention_purges WHERE org_id = ?',
      [org],
    );
    expect(purge?.receipt_id).toBe(`org-purge:${org}`);
    const { tally, ok } = await auditFrom(after);
    expect(tally).toMatchObject({ gaps: 0, mismatched: 0 });
    expect(ok).toBe(true);
  });
});

describe('retention sweep purge', () => {
  it('removes the seals of swept scans with a signed purge, and the audit stays quiet about them', async () => {
    const { after, ids } = await fresh(2);
    kit.clock.set(kit.clock.now() + 5 * 365 * 86_400_000);
    await sweepClass(ctx(), 'scans');
    expect(await sealCount(ids)).toBe(0);
    const { tally } = await auditFrom(after);
    expect(tally.gaps).toBe(0);
    expect(tally.mismatched).toBe(0);
  });
});
