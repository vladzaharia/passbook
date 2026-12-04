import type { Mode } from '../../../shared/contracts/common.ts';
import { all, stmt } from '../../platform/db.ts';

export interface SealRow {
  seq: number;
  scan_id: string;
  org_id: string;
  mode: Mode;
}

export interface PurgeWrite {
  id: string;
  orgId: string;
  mode: Mode;
  seqs: readonly number[];
  scanIds: readonly string[];
  receiptId: string;
  mac: string;
  /** A sweep purge needs its receipt row; the test-window purge has none. */
  needsReceipt: boolean;
}

export const sealsOf = (db: D1Database, scanIds: readonly string[]): Promise<SealRow[]> =>
  all<SealRow>(
    db,
    `SELECT seq, scan_id, org_id, mode FROM scan_retention_seals
     WHERE scan_id IN (SELECT value FROM json_each(?)) ORDER BY seq`,
    [JSON.stringify(scanIds)],
  );

/**
 * The purge header, its per-sequence rows and the seal delete. They land only once the scans are gone (and the
 * receipt exists, for a sweep), so a lost race leaves all three unwritten.
 */
export function purgeStmts(db: D1Database, p: PurgeWrite): D1PreparedStatement[] {
  const header = [p.id, p.orgId, p.mode, JSON.stringify(p.seqs), p.receiptId, p.mac];
  const gone = 'NOT EXISTS (SELECT 1 FROM scans WHERE id IN (SELECT value FROM json_each(?)))';
  const insert =
    'INSERT INTO scan_retention_purges (id, org_id, mode, seqs, receipt_id, mac) SELECT ?, ?, ?, ?, ?, ?';
  return [
    p.needsReceipt
      ? stmt(
          db,
          `${insert} WHERE EXISTS (SELECT 1 FROM retention_receipts WHERE id = ?) AND ${gone}`,
          [...header, p.receiptId, JSON.stringify(p.scanIds)],
        )
      : stmt(db, `${insert} WHERE ${gone}`, [...header, JSON.stringify(p.scanIds)]),
    stmt(
      db,
      `INSERT INTO scan_retention_purged (seq, purge_id)
       SELECT value, ? FROM json_each(?) WHERE EXISTS (SELECT 1 FROM scan_retention_purges WHERE id = ?)`,
      [p.id, JSON.stringify(p.seqs), p.id],
    ),
    stmt(
      db,
      `DELETE FROM scan_retention_seals
       WHERE seq IN (SELECT value FROM json_each(?)) AND EXISTS (SELECT 1 FROM scan_retention_purges WHERE id = ?)`,
      [JSON.stringify(p.seqs), p.id],
    ),
  ];
}
