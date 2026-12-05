import type { Mode } from '../../../shared/contracts/common.ts';
import { all, stmt } from '../../platform/db.ts';

export interface SealRow {
  seq: number;
  scan_id: string;
  org_id: string;
  mode: Mode;
  proof_mac: string;
  /** The scan's current org and mode, null once it is gone. */
  scan_org_id: string | null;
  scan_mode: Mode | null;
}

export interface PurgeWrite {
  id: string;
  orgId: string;
  mode: Mode;
  cutoff: number;
  seqs: readonly number[];
  /** Each sequence's seal hash, in the order of `seqs`. */
  hashes: readonly string[];
  scanIds: readonly string[];
  receiptId: string;
  mac: string;
  /** A sweep purge needs its receipt row; the test-window purge has none. */
  needsReceipt: boolean;
}

export const sealsOf = (db: D1Database, scanIds: readonly string[]): Promise<SealRow[]> =>
  all<SealRow>(
    db,
    `SELECT z.seq, z.scan_id, z.org_id, z.mode, z.proof_mac, s.org_id AS scan_org_id, s.mode AS scan_mode
     FROM scan_retention_seals z LEFT JOIN scans s ON s.id = z.scan_id
     WHERE z.scan_id IN (SELECT value FROM json_each(?)) ORDER BY z.seq`,
    [JSON.stringify(scanIds)],
  );

/** Up to `limit` seals of an org in purge whose scans are gone: the org purge lets them go. */
export const goneSealsOfPurgedOrg = (
  db: D1Database,
  orgId: string,
  limit: number,
): Promise<SealRow[]> =>
  all<SealRow>(
    db,
    `SELECT z.seq, z.scan_id, z.org_id, z.mode, z.proof_mac, NULL AS scan_org_id, NULL AS scan_mode FROM scan_retention_seals z
     WHERE z.org_id = ? AND NOT EXISTS (SELECT 1 FROM scans s WHERE s.id = z.scan_id)
       AND EXISTS (SELECT 1 FROM orgs o WHERE o.id = z.org_id AND o.status = 'deleted' AND o.purge_started_at IS NOT NULL)
     ORDER BY z.seq LIMIT ?`,
    [orgId, limit],
  );

/**
 * The purge header, its per-sequence rows and the seal delete. They land only once the scans are gone (and the
 * receipt exists, for a sweep), so a lost race leaves all three unwritten.
 */
export function purgeStmts(db: D1Database, p: PurgeWrite): D1PreparedStatement[] {
  const header = [p.id, p.orgId, p.mode, p.cutoff, JSON.stringify(p.seqs), p.receiptId, p.mac];
  const gone = 'NOT EXISTS (SELECT 1 FROM scans WHERE id IN (SELECT value FROM json_each(?)))';
  const insert =
    'INSERT INTO scan_retention_purges (id, org_id, mode, cutoff, seqs, receipt_id, mac) SELECT ?, ?, ?, ?, ?, ?, ?';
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
      `INSERT INTO scan_retention_purged (seq, purge_id, n, h)
       SELECT json_extract(e.value, '$[0]'), p.id, p.n, json_extract(e.value, '$[1]')
       FROM json_each(?) e JOIN scan_retention_purges p ON p.id = ?`,
      [JSON.stringify(p.seqs.map((seq, i) => [seq, p.hashes[i]])), p.id],
    ),
    stmt(
      db,
      `DELETE FROM scan_retention_seals
       WHERE seq IN (SELECT value FROM json_each(?)) AND EXISTS (SELECT 1 FROM scan_retention_purges WHERE id = ?)`,
      [JSON.stringify(p.seqs), p.id],
    ),
  ];
}
