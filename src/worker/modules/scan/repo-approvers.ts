import type { Mode } from '../../../shared/contracts/common.ts';
import type { ScanRole } from '../../../shared/contracts/scan.ts';
import { all, first } from '../../platform/db.ts';
import { STAFF_IDLE_MS, STAFF_MAX_MS } from './staff-limits.ts';

/** The requester's own live request for this action: the floor Approve as is allowed at. */
export function liveRequestFor(
  db: D1Database,
  orgId: string,
  mode: Mode,
  scannerId: string,
  requestHash: string,
) {
  return first<{ needs: 'manager' | 'desk' }>(
    db,
    `SELECT needs FROM scan_help_requests WHERE org_id=? AND mode=? AND requester_scanner_id=?
       AND request_hash=? AND state IN ('open','claimed') ORDER BY raised_at DESC LIMIT 1`,
    [orgId, mode, scannerId, requestHash],
  );
}

export interface OnShift {
  id: string;
  name: string;
  role: ScanRole;
  scannerId: string;
  deviceName: string | null;
  authEpoch: number;
}

/** People signed in, not idle, on other Staff devices of this session (never admins). */
export function onShiftStaff(
  db: D1Database,
  p: {
    orgId: string;
    mode: Mode;
    sessionId: string;
    exceptScannerId: string;
    exceptStaffId: string;
    now: number;
    /** Only this person: the commit's own re-check of the list. */
    staffId?: string;
  },
) {
  return all<OnShift>(
    db,
    `SELECT s.id AS id, s.name AS name, s.role AS role, d.id AS scannerId, d.name AS deviceName,
              s.auth_epoch AS authEpoch
       FROM scanners d
       JOIN scanning_devices g ON g.scanner_id=d.id AND g.org_id=d.org_id
       JOIN scan_staff s ON s.id=d.staff_id AND s.org_id=d.org_id
      WHERE d.org_id=? AND d.mode=? AND g.session_id=? AND d.device_role='scan' AND d.id<>?
        AND d.kind='device' AND d.revoked_at IS NULL
        AND d.staff_auth_epoch=s.auth_epoch
        AND s.id<>? AND s.disabled_at IS NULL AND s.role IN ('desk','manager')
        ${p.staffId ? 'AND s.id=?' : ''}
        AND ?-COALESCE(d.staff_seen_at,0)<=?
        AND ?<=COALESCE(d.staff_until, COALESCE(d.staff_since,0)+?)
      ORDER BY s.name, s.id LIMIT 100`,
    [
      p.orgId,
      p.mode,
      p.sessionId,
      p.exceptScannerId,
      p.exceptStaffId,
      ...(p.staffId ? [p.staffId] : []),
      p.now,
      STAFF_IDLE_MS,
      p.now,
      STAFF_MAX_MS,
    ],
  );
}

/** The raw org setting row, read past the isolate cache so a stricter mode takes hold at once. */
export const approvalPinValue = (db: D1Database, orgId: string, key: string) =>
  first<{ value: string }>(db, 'SELECT value FROM settings WHERE scope = ? AND key = ?', [
    `org:${orgId}`,
    key,
  ]);

export const APPROVALS_PER_HOUR = 60;
export const APPROVAL_HOUR_MS = 3_600_000;

/** Approve as decisions a person gave (named) or took (tapped) since a time; binds org, mode, since, staff, staff. */
export const APPROVE_AS_COUNT_SQL = `SELECT COUNT(*) FROM scans WHERE org_id=? AND mode=? AND at>? AND state='done'
       AND approved_for IS NOT NULL AND (approved_for=? OR approved_by=?)`;

/**
 * Approvals a person gave inside the hour through Approve as, as the named approver or as the tapper:
 * they count with the help approvals against the same hourly cap (D16, D29).
 */
export async function approveAsUsed(
  db: D1Database,
  p: { orgId: string; mode: Mode; staffId: string; since: number },
): Promise<number> {
  const row = await first<{ n: number }>(db, `SELECT (${APPROVE_AS_COUNT_SQL}) AS n`, [
    p.orgId,
    p.mode,
    p.since,
    p.staffId,
    p.staffId,
  ]);
  return row?.n ?? 0;
}
