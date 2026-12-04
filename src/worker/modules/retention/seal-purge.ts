import type { Mode } from '../../../shared/contracts/common.ts';
import { all, stmt } from '../../platform/db.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { signPurge } from '../scan/retention-seal.ts';

interface SealRow {
  seq: number;
  scan_id: string;
  org_id: string;
  mode: Mode;
}

/**
 * The statements that let the seals of the scans a sweep chunk deletes go: per org and mode, one signed purge
 * naming their sequences, then the seals. They follow the scan delete in its batch and land only while its
 * receipt exists and the scans are gone, so a lost race leaves seals and purge unwritten. A seal can't be
 * deleted without a purge (trigger), so a seal missing without one is a deletion the audit reports.
 */
export async function sealPurgeStmts(
  ctx: ServiceContext,
  scanIds: readonly string[],
  receiptId: string,
): Promise<D1PreparedStatement[]> {
  const seals = await all<SealRow>(
    ctx.env.DB,
    `SELECT seq, scan_id, org_id, mode FROM scan_retention_seals
     WHERE scan_id IN (SELECT value FROM json_each(?)) ORDER BY seq`,
    [JSON.stringify(scanIds)],
  );
  const groups = new Map<string, SealRow[]>();
  for (const s of seals) {
    const key = `${s.org_id}\u0000${s.mode}`;
    groups.set(key, [...(groups.get(key) ?? []), s]);
  }
  const out: D1PreparedStatement[] = [];
  for (const rows of groups.values()) {
    const first = rows[0];
    const last = rows.at(-1);
    if (!first || !last) continue;
    const seqs = rows.map((r) => r.seq);
    const id = ctx.ids.id();
    const mac = await signPurge(ctx.env, {
      orgId: first.org_id,
      mode: first.mode,
      seqs,
      receiptId,
    });
    out.push(
      stmt(
        ctx.env.DB,
        `INSERT INTO scan_retention_purges (id, org_id, mode, seqs, min_seq, max_seq, receipt_id, mac)
         SELECT ?, ?, ?, ?, ?, ?, ?, ?
         WHERE EXISTS (SELECT 1 FROM retention_receipts WHERE id = ?)
           AND NOT EXISTS (SELECT 1 FROM scans WHERE id IN (SELECT value FROM json_each(?)))`,
        [
          id,
          first.org_id,
          first.mode,
          JSON.stringify(seqs),
          first.seq,
          last.seq,
          receiptId,
          mac,
          receiptId,
          JSON.stringify(rows.map((r) => r.scan_id)),
        ],
      ),
      stmt(
        ctx.env.DB,
        `DELETE FROM scan_retention_seals
         WHERE seq IN (SELECT value FROM json_each(?)) AND EXISTS (SELECT 1 FROM scan_retention_purges WHERE id = ?)`,
        [JSON.stringify(seqs), id],
      ),
    );
  }
  return out;
}
