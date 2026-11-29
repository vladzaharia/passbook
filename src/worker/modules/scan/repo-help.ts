import type { Mode } from '../../../shared/contracts/common.ts';
import type { ScanRole } from '../../../shared/contracts/scan.ts';
import type {
  ScanHelpKind,
  ScanHelpRequest,
  ScanHelpState,
  ScanHelpTopic,
} from '../../../shared/contracts/scan-help.ts';
import { all, first, run, type SqlValue } from '../../platform/db.ts';
import { RACE_HELP_TRANSITION } from './race-tags.ts';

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
  version: number;
}

const SELECT = `SELECT h.*, d.device_role AS requester_device_role FROM scan_help_requests h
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
}

export async function insertHelp(db: D1Database, h: NewHelp): Promise<void> {
  await run(
    db,
    `INSERT INTO scan_help_requests (id, org_id, mode, session_id, zone_id, requester_scanner_id,
      requester_staff_id, requester_role, kind, topic, needs, request_hash, pass_id, template_id, scan_id,
      reason_code, action_id, action_kind, amount, max, raised_at, expires_at, idempotency_key)
     VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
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
    ],
  );
}

export const helpById = (
  db: D1Database,
  orgId: string,
  mode: Mode,
  id: string,
): Promise<HelpRow | null> =>
  first<HelpRow>(db, `${SELECT} WHERE h.id=? AND h.org_id=? AND h.mode=?`, [id, orgId, mode]);

export const helpByKey = (
  db: D1Database,
  orgId: string,
  mode: Mode,
  scannerId: string,
  key: string,
): Promise<HelpRow | null> =>
  first<HelpRow>(
    db,
    `${SELECT} WHERE h.requester_scanner_id=? AND h.idempotency_key=? AND h.org_id=? AND h.mode=?`,
    [scannerId, key, orgId, mode],
  );

/** A session's requests newest first: open ones only, or one requester's own. */
export function listHelp(
  db: D1Database,
  orgId: string,
  mode: Mode,
  sessionId: string,
  filter: { open?: boolean; requesterScannerId?: string },
): Promise<HelpRow[]> {
  const where = ['h.org_id=?', 'h.mode=?', 'h.session_id=?'];
  const params: SqlValue[] = [orgId, mode, sessionId];
  if (filter.open) where.push("h.state IN ('open','claimed')");
  if (filter.requesterScannerId) {
    where.push('h.requester_scanner_id=?');
    params.push(filter.requesterScannerId);
  }
  return all<HelpRow>(
    db,
    `${SELECT} WHERE ${where.join(' AND ')} ORDER BY h.raised_at DESC, h.id DESC LIMIT 100`,
    params,
  );
}

/**
 * One conditional step on (id, state, version): whether it applied. `now` fences a step out of open or
 * claimed to a request still in time; only the expiry itself passes null.
 */
export async function transitionHelp(
  db: D1Database,
  at: {
    orgId: string;
    mode: Mode;
    id: string;
    from: readonly ScanHelpState[];
    version: number;
    now: number | null;
  },
  set: Record<string, SqlValue>,
): Promise<boolean> {
  const columns = Object.keys(set);
  for (const name of columns)
    if (!/^[a-z_][a-z0-9_]*$/.test(name)) throw new Error(`Invalid SQL identifier: ${name}`);
  const marks = at.from.map(() => '?').join(',');
  const done = await run(
    db,
    `${RACE_HELP_TRANSITION} UPDATE scan_help_requests SET ${columns.map((c) => `${c}=?`).join(', ')}${columns.length ? ', ' : ''}version=version+1
     WHERE id=? AND org_id=? AND mode=? AND state IN (${marks}) AND version=?${at.now === null ? '' : ' AND expires_at>?'}`,
    [
      ...columns.map((c) => set[c]),
      at.id,
      at.orgId,
      at.mode,
      ...at.from,
      at.version,
      ...(at.now === null ? [] : [at.now]),
    ],
  );
  return done.changes === 1;
}

/** Open or claimed requests past their time, and approvals whose grant lapsed, to expire. */
export function lapsedHelp(db: D1Database, now: number, limit: number): Promise<HelpRow[]> {
  return all<HelpRow>(
    db,
    `${SELECT} WHERE (h.state IN ('open','claimed') AND h.expires_at<=?)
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
    `${SELECT} WHERE h.state='open' AND h.raised_at<=? AND h.expires_at>? ORDER BY h.raised_at LIMIT ?`,
    [raisedBy, now, limit],
  );
}

/** The scan a request names: org and mode fenced. */
export function helpScan(db: D1Database, orgId: string, mode: Mode, scanId: string) {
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
  }>(
    db,
    `SELECT id, pass_id, template_id, scanner_id, actor_key, staff_id, api_key_id, reason, outcome, at
     FROM scans WHERE id=? AND org_id=? AND mode=?`,
    [scanId, orgId, mode],
  );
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
  return first<{ auth_epoch: number; role: ScanRole }>(
    db,
    'SELECT auth_epoch, role FROM scan_staff WHERE id=? AND org_id=? AND disabled_at IS NULL',
    [staffId, orgId],
  );
}

/** Reads for the raise limits (D17) and the approver cap (D16). */
export async function helpLoad(
  db: D1Database,
  at: { orgId: string; mode: Mode; sessionId: string; scannerId: string; now: number },
): Promise<{ recent: number; open: number; sessionOpen: number; lastCancelAt: number | null }> {
  const row = await first<{
    recent: number;
    open: number;
    session_open: number;
    last_cancel: number | null;
  }>(
    db,
    `SELECT
       (SELECT COUNT(*) FROM scan_help_requests WHERE org_id=?1 AND mode=?2 AND requester_scanner_id=?4 AND raised_at>?5) AS recent,
       (SELECT COUNT(*) FROM scan_help_requests WHERE org_id=?1 AND mode=?2 AND requester_scanner_id=?4 AND state IN ('open','claimed')) AS open,
       (SELECT COUNT(*) FROM scan_help_requests WHERE org_id=?1 AND mode=?2 AND session_id=?3 AND state IN ('open','claimed')) AS session_open,
       (SELECT MAX(decided_at) FROM scan_help_requests WHERE org_id=?1 AND mode=?2 AND requester_scanner_id=?4 AND state='cancelled') AS last_cancel`,
    [at.orgId, at.mode, at.sessionId, at.scannerId, at.now - 10 * 60_000],
  );
  return {
    recent: row?.recent ?? 0,
    open: row?.open ?? 0,
    sessionOpen: row?.session_open ?? 0,
    lastCancelAt: row?.last_cancel ?? null,
  };
}

/** Approvals one approver (a staff member, or an admin) decided since `since`. */
export async function approvalsSince(
  db: D1Database,
  at: { orgId: string; mode: Mode; staffId: string | null; userId: string | null; since: number },
): Promise<number> {
  const row = await first<{ n: number }>(
    db,
    `SELECT COUNT(*) AS n FROM scan_help_requests WHERE org_id=? AND mode=? AND decided_at>?
       AND resolved_by IN ('responder','admin') AND state IN ('approved','used','expired')
       AND (decided_by_staff_id IS ? AND decided_by_user_id IS ?)`,
    [at.orgId, at.mode, at.since, at.staffId, at.userId],
  );
  return row?.n ?? 0;
}
