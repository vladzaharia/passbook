import type { Mode } from '../../../shared/contracts/common.ts';
import type { SqlValue } from '../../platform/db.ts';
import type { HelpRow } from './repo-help.ts';
import { type ScanReadAuthority, scanRead } from './repo-read-authority.ts';

/** SQL comment tag race tests match the help read on. */
export const RACE_HELP_READ = '/* race:help-read */';

const FROM = (auth: ScanReadAuthority) => `FROM ${auth.rows}scan_help_requests h
  LEFT JOIN scanners d ON d.id=h.requester_scanner_id AND d.org_id=h.org_id AND d.mode=h.mode`;
const COLUMNS = 'SELECT h.*, d.device_role AS requester_device_role';

/** One request under the actor's fence: a revoked device, suspended org or disabled staff reads nothing. */
export async function helpByIdRead(
  db: D1Database,
  auth: ScanReadAuthority,
  orgId: string,
  mode: Mode,
  id: string,
): Promise<HelpRow | null> {
  const res = await scanRead(
    db,
    auth,
    `${RACE_HELP_READ} ${COLUMNS} ${FROM(auth)}
     WHERE ${auth.present} AND h.org_id = ao.org_id AND h.mode = ao.mode
       AND h.id=? AND h.org_id=? AND h.mode=?`,
    [id, orgId, mode],
  ).all<HelpRow>();
  return res.results[0] ?? null;
}

/** A session's requests newest first under the actor's fence: open ones only, or one requester's own. */
export async function listHelpRead(
  db: D1Database,
  auth: ScanReadAuthority,
  orgId: string,
  mode: Mode,
  sessionId: string,
  filter: { open?: boolean; requesterScannerId?: string; cursor?: string; limit?: number },
): Promise<HelpRow[]> {
  const where = ['h.org_id=?', 'h.mode=?', 'h.session_id=?'];
  const params: SqlValue[] = [orgId, mode, sessionId];
  if (filter.open) where.push("h.state IN ('open','claimed')");
  if (filter.requesterScannerId) {
    where.push('h.requester_scanner_id=?');
    params.push(filter.requesterScannerId);
  }
  if (filter.cursor) {
    where.push(
      '(h.raised_at, h.id) < (SELECT c.raised_at, c.id FROM scan_help_requests c WHERE c.id=? AND c.org_id=?)',
    );
    params.push(filter.cursor, orgId);
  }
  params.push(filter.limit ?? 100);
  const res = await scanRead(
    db,
    auth,
    `${RACE_HELP_READ} ${COLUMNS} ${FROM(auth)}
     WHERE ${auth.present} AND h.org_id = ao.org_id AND h.mode = ao.mode AND ${where.join(' AND ')}
     ORDER BY h.raised_at DESC, h.id DESC LIMIT ?`,
    params,
  ).all<HelpRow>();
  return res.results;
}
