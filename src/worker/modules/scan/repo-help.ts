import type { AssuranceLevel } from '../../../shared/contracts/assurance.ts';
import type { Mode } from '../../../shared/contracts/common.ts';
import type { ScanRole } from '../../../shared/contracts/scan.ts';
import type {
  ScanHelpKind,
  ScanHelpRequest,
  ScanHelpState,
  ScanHelpTopic,
} from '../../../shared/contracts/scan-help.ts';
import { all, first, run } from '../../platform/db.ts';

export interface HelpRow {
  id: string;
  org_id: string;
  mode: Mode;
  session_id: string;
  zone_id: string | null;
  requester_scanner_id: string;
  requester_staff_id: string | null;
  requester_role: ScanRole | null;
  requester_device_role: string | null;
  kind: ScanHelpRequest['kind'];
  topic: ScanHelpRequest['topic'];
  needs: ScanHelpRequest['needs'];
  request_hash: string | null;
  pass_id: string | null;
  template_id: string | null;
  scan_id: string | null;
  reason_code: string | null;
  action_id: string | null;
  action_kind: string | null;
  amount: number | null;
  max: number | null;
  state: ScanHelpState;
  level: ScanHelpRequest['level'];
  raised_at: number;
  expires_at: number;
  claimed_by_staff_id: string | null;
  claimed_by_scanner_id: string | null;
  claimed_at: number | null;
  decided_by_staff_id: string | null;
  decided_by_scanner_id: string | null;
  decided_by_user_id: string | null;
  decided_auth_epoch: number | null;
  decided_at: number | null;
  deny_reason: ScanHelpRequest['denyReason'];
  resolved_by: ScanHelpRequest['resolvedBy'];
  grant_expires_at: number | null;
  used_scan_id: string | null;
  used_at: number | null;
  idempotency_key: string;
  needs_level: AssuranceLevel | null;
  decided_level: AssuranceLevel | null;
  coming_staff_id: string | null;
  coming_name: string | null;
  extended_at: number | null;
  version: number;
}

export const HELP_SELECT = `SELECT h.*, d.device_role AS requester_device_role FROM scan_help_requests h
  LEFT JOIN scanners d ON d.id=h.requester_scanner_id AND d.org_id=h.org_id AND d.mode=h.mode`;

export const helpOf = (r: HelpRow): ScanHelpRequest => ({
  id: r.id,
  sessionId: r.session_id,
  zoneId: r.zone_id,
  requesterScannerId: r.requester_scanner_id,
  requesterStaffId: r.requester_staff_id,
  requesterRole: r.requester_role,
  requesterClass: r.requester_device_role === 'kiosk' ? 'kiosk' : 'scan',
  kind: r.kind,
  topic: r.topic,
  needs: r.needs,
  requestHash: r.request_hash,
  passId: r.pass_id,
  scanId: r.scan_id,
  reasonCode: r.reason_code,
  actionId: r.action_id,
  amount: r.amount,
  max: r.max,
  state: r.state,
  level: r.level,
  raisedAt: r.raised_at,
  expiresAt: r.expires_at,
  claimedByStaffId: r.claimed_by_staff_id,
  claimedByScannerId: r.claimed_by_scanner_id,
  claimedAt: r.claimed_at,
  decidedByStaffId: r.decided_by_staff_id,
  decidedByScannerId: r.decided_by_scanner_id,
  decidedAt: r.decided_at,
  denyReason: r.deny_reason,
  resolvedBy: r.resolved_by,
  grantExpiresAt: r.grant_expires_at,
  usedScanId: r.used_scan_id,
  ...(r.needs_level ? { needsLevel: r.needs_level } : {}),
  decidedLevel: r.decided_level,
  comingName: r.coming_name,
  extendedAt: r.extended_at,
  version: r.version,
});

export interface NewHelp {
  id: string;
  orgId: string;
  mode: Mode;
  sessionId: string;
  zoneId: string | null;
  requesterScannerId: string;
  requesterStaffId: string | null;
  requesterRole: ScanRole | null;
  kind: ScanHelpKind;
  topic: ScanHelpTopic;
  needs: 'manager' | 'desk';
  requestHash: string | null;
  passId: string | null;
  templateId: string | null;
  scanId: string | null;
  reasonCode: string | null;
  actionId: string | null;
  actionKind: string | null;
  amount: number | null;
  max: number | null;
  raisedAt: number;
  expiresAt: number;
  idempotencyKey: string;
  needsLevel?: AssuranceLevel;
}

export async function insertHelp(db: D1Database, h: NewHelp): Promise<void> {
  await run(
    db,
    `INSERT INTO scan_help_requests (id, org_id, mode, session_id, zone_id, requester_scanner_id,
      requester_staff_id, requester_role, kind, topic, needs, request_hash, pass_id, template_id, scan_id,
      reason_code, action_id, action_kind, amount, max, raised_at, expires_at, idempotency_key, needs_level)
     VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
    [
      h.id,
      h.orgId,
      h.mode,
      h.sessionId,
      h.zoneId,
      h.requesterScannerId,
      h.requesterStaffId,
      h.requesterRole,
      h.kind,
      h.topic,
      h.needs,
      h.requestHash,
      h.passId,
      h.templateId,
      h.scanId,
      h.reasonCode,
      h.actionId,
      h.actionKind,
      h.amount,
      h.max,
      h.raisedAt,
      h.expiresAt,
      h.idempotencyKey,
      h.needsLevel ?? null,
    ],
  );
}

export const helpById = (
  db: D1Database,
  orgId: string,
  mode: Mode,
  id: string,
): Promise<HelpRow | null> =>
  first<HelpRow>(db, `${HELP_SELECT} WHERE h.id=? AND h.org_id=? AND h.mode=?`, [id, orgId, mode]);

export const helpByKey = (
  db: D1Database,
  orgId: string,
  mode: Mode,
  scannerId: string,
  key: string,
): Promise<HelpRow | null> =>
  first<HelpRow>(
    db,
    `${HELP_SELECT} WHERE h.requester_scanner_id=? AND h.idempotency_key=? AND h.org_id=? AND h.mode=?`,
    [scannerId, key, orgId, mode],
  );

/** Open or claimed requests past their time, and approvals whose grant lapsed, to expire. */
export function lapsedHelp(db: D1Database, now: number, limit: number): Promise<HelpRow[]> {
  return all<HelpRow>(
    db,
    `${HELP_SELECT} WHERE (h.state IN ('open','claimed') AND h.expires_at<=?)
        OR (h.state='approved' AND h.grant_expires_at<=?)
     ORDER BY h.expires_at LIMIT ?`,
    [now, now, limit],
  );
}

/** Open requests raised at or before `raisedBy` that are still in time. */
export function unclaimedHelp(
  db: D1Database,
  raisedBy: number,
  limit: number,
  now: number,
): Promise<HelpRow[]> {
  return all<HelpRow>(
    db,
    `${HELP_SELECT} WHERE h.state='open' AND h.raised_at<=? AND h.expires_at>? ORDER BY h.raised_at LIMIT ?`,
    [raisedBy, now, limit],
  );
}

/**
 * The scan a request names: org and mode fenced. With `ownKey`, `scanId` is the idempotency key the
 * device sent (a kiosk's own scan id) and only that device's own scan matches (K-D18).
 */
export function helpScan(
  db: D1Database,
  orgId: string,
  mode: Mode,
  scanId: string,
  ownKey?: { actorKey: string },
) {
  return first<{
    id: string;
    pass_id: string | null;
    template_id: string | null;
    scanner_id: string | null;
    actor_key: string;
    staff_id: string | null;
    api_key_id: string | null;
    reason: string | null;
    outcome: string | null;
    at: number;
    approved_for: string | null;
  }>(
    db,
    `SELECT id, pass_id, template_id, scanner_id, actor_key, staff_id, api_key_id, reason, outcome, at,
       approved_for
     FROM scans WHERE ${ownKey ? 'actor_key=? AND idempotency_key=?' : 'id=?'} AND org_id=? AND mode=?`,
    [...(ownKey ? [ownKey.actorKey, scanId] : [scanId]), orgId, mode],
  );
}

/** Whether this kiosk made a later scan than `scan`: a `kiosk_admit` names only the latest act. */
export async function newerOwnScan(
  db: D1Database,
  actor: { orgId: string; mode: Mode; actorKey: string },
  scan: { at: number },
): Promise<boolean> {
  const row = await first<{ n: number }>(
    db,
    'SELECT 1 AS n FROM scans WHERE actor_key=? AND org_id=? AND mode=? AND at>? LIMIT 1',
    [actor.actorKey, actor.orgId, actor.mode, scan.at],
  );
  return row !== null;
}

/** Whether the session lets devices ask another device's staff to approve. */
export async function remoteApprovalsOn(
  db: D1Database,
  orgId: string,
  mode: Mode,
  sessionId: string,
): Promise<boolean> {
  const row = await first<{ remote_approvals: number }>(
    db,
    'SELECT remote_approvals FROM scanning_sessions WHERE id=? AND org_id=? AND mode=?',
    [sessionId, orgId, mode],
  );
  return row?.remote_approvals === 1;
}

/** The approver's current epoch, and whether they are still enabled. */
export function helpStaff(db: D1Database, orgId: string, staffId: string) {
  return first<{ auth_epoch: number; role: ScanRole; name: string }>(
    db,
    'SELECT auth_epoch, role, name FROM scan_staff WHERE id=? AND org_id=? AND disabled_at IS NULL',
    [staffId, orgId],
  );
}

/** Reads for the raise limits (D17) and the approver cap (D16). */
export async function helpLoad(
  db: D1Database,
  at: { orgId: string; mode: Mode; sessionId: string; scannerId: string; now: number },
): Promise<{
  recent: number;
  recentAdmit: number;
  open: number;
  sessionOpen: number;
  lastCancelAt: number | null;
}> {
  const row = await first<{
    recent: number;
    recent_admit: number;
    open: number;
    session_open: number;
    last_cancel: number | null;
  }>(
    db,
    `SELECT
       (SELECT COUNT(*) FROM scan_help_requests WHERE org_id=?1 AND mode=?2 AND requester_scanner_id=?4 AND raised_at>?5) AS recent,
       (SELECT COUNT(*) FROM scan_help_requests WHERE org_id=?1 AND mode=?2 AND requester_scanner_id=?4 AND topic='kiosk_admit' AND raised_at>?5) AS recent_admit,
       (SELECT COUNT(*) FROM scan_help_requests WHERE org_id=?1 AND mode=?2 AND requester_scanner_id=?4 AND state IN ('open','claimed')) AS open,
       (SELECT COUNT(*) FROM scan_help_requests WHERE org_id=?1 AND mode=?2 AND session_id=?3 AND state IN ('open','claimed')) AS session_open,
       (SELECT MAX(MAX(COALESCE(decided_at,0), COALESCE(withdrawn_at,0))) FROM scan_help_requests WHERE org_id=?1 AND mode=?2 AND requester_scanner_id=?4 AND state='cancelled') AS last_cancel`,
    [at.orgId, at.mode, at.sessionId, at.scannerId, at.now - 10 * 60_000],
  );
  return {
    recent: row?.recent ?? 0,
    recentAdmit: row?.recent_admit ?? 0,
    open: row?.open ?? 0,
    sessionOpen: row?.session_open ?? 0,
    lastCancelAt: row?.last_cancel ?? null,
  };
}

/** The open, claimed and approved-unused requests a device raised for one action (its request hash). */
export const openHelpForAction = (
  db: D1Database,
  at: { orgId: string; mode: Mode; scannerId: string; requestHash: string },
): Promise<HelpRow[]> =>
  all<HelpRow>(
    db,
    `${HELP_SELECT} WHERE h.org_id=? AND h.mode=? AND h.requester_scanner_id=? AND h.request_hash=?
       AND h.state IN ('open','claimed','approved')`,
    [at.orgId, at.mode, at.scannerId, at.requestHash],
  );

/** The name of the device that raised the request, within its org and mode. */
export async function requesterDeviceName(
  db: D1Database,
  row: Pick<HelpRow, 'requester_scanner_id' | 'org_id' | 'mode'>,
): Promise<string | null> {
  const found = await first<{ name: string }>(
    db,
    'SELECT name FROM scanners WHERE id = ? AND org_id = ? AND mode = ?',
    [row.requester_scanner_id, row.org_id, row.mode],
  );
  return found?.name ?? null;
}
