import type { Mode } from '../../../shared/contracts/common.ts';
import type { ScanHelpState } from '../../../shared/contracts/scan-help.ts';
import { all, first, type SqlValue } from '../../platform/db.ts';
import { HELP_SELECT, type HelpRow } from './repo-help.ts';

export interface AdminHelpFilter {
  sessionId?: string;
  /** Matches the requester or the one who decided. */
  scannerId?: string;
  state?: ScanHelpState;
  from?: number;
  to?: number;
  cursor?: string;
  limit: number;
}

/** An org's requests newest first, in one mode. */
export function listHelpAdmin(
  db: D1Database,
  orgId: string,
  mode: Mode,
  f: AdminHelpFilter,
): Promise<HelpRow[]> {
  const where = ['h.org_id=?', 'h.mode=?'];
  const params: SqlValue[] = [orgId, mode];
  if (f.sessionId) {
    where.push('h.session_id=?');
    params.push(f.sessionId);
  }
  if (f.scannerId) {
    where.push('(h.requester_scanner_id=? OR h.decided_by_scanner_id=?)');
    params.push(f.scannerId, f.scannerId);
  }
  if (f.state) {
    where.push('h.state=?');
    params.push(f.state);
  }
  if (f.from !== undefined) {
    where.push('h.raised_at>=?');
    params.push(f.from);
  }
  if (f.to !== undefined) {
    where.push('h.raised_at<=?');
    params.push(f.to);
  }
  if (f.cursor) {
    where.push(
      '(h.raised_at, h.id) < (SELECT c.raised_at, c.id FROM scan_help_requests c WHERE c.id=? AND c.org_id=? AND c.mode=?)',
    );
    params.push(f.cursor, orgId, mode);
  }
  params.push(f.limit);
  return all<HelpRow>(
    db,
    `${HELP_SELECT} WHERE ${where.join(' AND ')} ORDER BY h.raised_at DESC, h.id DESC LIMIT ?`,
    params,
  );
}

/** By id alone: the route proves the row's org before it answers. */
export const helpByIdAny = (db: D1Database, mode: Mode, id: string): Promise<HelpRow | null> =>
  first<HelpRow>(db, `${HELP_SELECT} WHERE h.id=? AND h.mode=?`, [id, mode]);

/** The session a scanner belongs to in this mode, for a list that names only the scanner. */
export async function sessionOfScanner(
  db: D1Database,
  mode: Mode,
  scannerId: string,
): Promise<{ sessionId: string; orgId: string } | null> {
  const row = await first<{ session_id: string; org_id: string }>(
    db,
    'SELECT session_id, org_id FROM scanning_devices WHERE scanner_id=? AND mode=?',
    [scannerId, mode],
  );
  return row ? { sessionId: row.session_id, orgId: row.org_id } : null;
}
