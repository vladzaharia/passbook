import { stmt } from '../../platform/db.ts';
import { ELIGIBLE, JOINS, PROJECTION } from './repo-lookup.ts';

/**
 * The pass behind a typed QuadCode, by its keyed reference under every live key version. An expired row is a miss. A retired row is
 * returned too, flagged, so the door can say the code was replaced; a print row carries the print's state.
 * A live row is preferred over a retired one.
 */
export const byQuadRefStmt = (
  db: D1Database,
  orgId: string,
  mode: 'live' | 'test',
  refs: readonly string[],
  now: number,
) =>
  stmt(
    db,
    `${PROJECTION.replace(
      'SELECT p.*,',
      `SELECT p.*, q.retired_at IS NOT NULL AS quad_retired, pr.status AS print_status,
    pr.voided_at AS print_voided_at, pr.void_cause AS print_void_cause,`,
    )} FROM pass_quad_codes q JOIN passes p ON p.id = q.pass_id
  LEFT JOIN pass_prints pr ON pr.id = q.print_id AND q.source = 'print' ${JOINS}
  WHERE q.org_id = ? AND q.mode = ? AND p.org_id = q.org_id AND p.mode = q.mode
    AND (q.expires_at IS NULL OR q.expires_at > ?)
    AND NOT (q.source = 'pass' AND (
      EXISTS (SELECT 1 FROM pass_rolling rl WHERE rl.pass_id = q.pass_id)
      OR EXISTS (SELECT 1 FROM pass_quad_codes g WHERE g.pass_id = q.pass_id AND g.source = 'guest')))
    AND q.quad_ref IN (${refs.map(() => '?').join(',')}) AND ${ELIGIBLE}
  ORDER BY q.retired_at IS NULL DESC LIMIT 1`,
    [orgId, mode, now, ...refs],
  );
