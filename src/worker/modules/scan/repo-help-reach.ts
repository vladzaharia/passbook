import type { AssuranceLevel } from '../../../shared/contracts/assurance.ts';
import type { Mode } from '../../../shared/contracts/common.ts';
import { all } from '../../platform/db.ts';
import { managersStmt } from './repo-counts.ts';
import { liveBindingSql } from './repo-staff-binding-check.ts';
import { type StaffScope, staffUsableAs } from './staff-usable.ts';

interface ReachRow {
  staff_via: string | null;
  staff_level: AssuranceLevel | null;
  staff_step_level: AssuranceLevel | null;
  staff_step_seen_at: number | null;
}

/** Staff devices of the session, other than the requester's, with a live binding in the role the request needs. */
export function reachRows(
  db: D1Database,
  at: {
    orgId: string;
    mode: Mode;
    sessionId: string;
    requesterScannerId: string;
    requesterStaffId: string | null;
    needs: 'manager' | 'desk';
  },
  now: number,
): Promise<ReachRow[]> {
  const live = liveBindingSql('s', 'st', now);
  const notSelf = at.requesterStaffId === null ? '' : ' AND s.staff_id <> ?';
  return all<ReachRow>(
    db,
    `SELECT s.staff_via, s.staff_level, s.staff_step_level, s.staff_step_seen_at
       FROM scanning_devices d
       JOIN scanners s ON s.id = d.scanner_id AND s.org_id = d.org_id
       JOIN scan_staff st ON st.id = s.staff_id AND st.org_id = s.org_id
      WHERE s.org_id = ? AND s.mode = ? AND d.session_id = ? AND s.id <> ?
        AND s.revoked_at IS NULL AND s.token_hash IS NOT NULL AND s.staff_id IS NOT NULL
        AND d.admin_user_id IS NULL${notSelf} AND s.device_role = 'scan'
        AND st.role IN (${at.needs === 'manager' ? "'manager'" : "'desk', 'manager'"}) AND ${staffUsableAs('s.mode', 'st', 's.id')} AND ${live.sql}`,
    [
      at.orgId,
      at.mode,
      at.sessionId,
      at.requesterScannerId,
      ...(at.requesterStaffId === null ? [] : [at.requesterStaffId]),
      ...live.params,
    ],
  );
}

/** Someone with a role that can answer a help request. */
export async function respondersExist(
  db: D1Database,
  orgId: string,
  mode: StaffScope,
): Promise<boolean> {
  return (await managersStmt(db, orgId, mode, true).first<{ has: number }>())?.has === 1;
}
