import type { Mode } from '../../../shared/contracts/common.ts';
import { eventTotalsStmt } from './repo-event-attendance.ts';
import { type ScanReadAuthority, scanRead } from './repo-read-authority.ts';

/** Only events tracking visits have an inside count for the monitor. */
export function livePlaceEventStmt(
  db: D1Database,
  auth: ScanReadAuthority,
  orgId: string,
  mode: Mode,
  eventId: string,
): D1PreparedStatement {
  return scanRead(
    db,
    auth,
    `SELECT e.name, e.capacity FROM ${auth.rows}scan_events e
      WHERE ${auth.present} AND ${auth.tenantOnce('e', 'scan_events')}
        AND e.id=? AND e.org_id=? AND e.mode=? AND e.archived_at IS NULL
        AND (e.reentry=1 OR EXISTS (SELECT 1 FROM admission_scopes a
          WHERE a.id=e.id AND a.org_id=e.org_id AND a.mode=e.mode))`,
    [eventId, orgId, mode],
  );
}

export { eventTotalsStmt as livePlaceTotalsStmt };
