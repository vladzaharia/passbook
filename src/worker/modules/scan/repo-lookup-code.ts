import { stmt } from '../../platform/db.ts';
import { SELECT } from './repo-lookup.ts';

/** `scanCodeDigest` is the stored spelling of the presented code (the digest when the column holds one). */
export const byScanCodeStmt = (
  db: D1Database,
  orgId: string,
  scanCodeDigest: string,
  mode: 'live' | 'test',
) =>
  stmt(db, `${SELECT} AND p.scan_code = ? ORDER BY (p.mode = ?) DESC LIMIT 2`, [
    orgId,
    scanCodeDigest,
    mode,
  ]);
