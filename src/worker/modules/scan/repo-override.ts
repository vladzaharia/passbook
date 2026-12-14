import type { AssuranceLevel, BadgeFactor } from '../../../shared/contracts/assurance.ts';
import type { Mode } from '../../../shared/contracts/common.ts';
import { all, first, run } from '../../platform/db.ts';
import { staffUsableSql } from './staff-usable.ts';

export type OverrideState = 'open' | 'pin' | 'granted' | 'used';

/** One in-person override, from the summary to the spent grant. Ids, hashes and levels only. */
export interface OverrideRow {
  id: string;
  orgId: string;
  mode: Mode;
  scannerId: string;
  requesterStaffId: string;
  requesterAuthEpoch: number;
  kind: 'act' | 'undo';
  requestHash: string;
  summaryHash: string;
  bindingHash: string;
  receipt: string;
  needs: 'manager' | 'desk';
  state: OverrideState;
  createdAt: number;
  expiresAt: number;
  pinExpiresAt: number | null;
  approverStaffId: string | null;
  approverBadgeId: string | null;
  approverAuthEpoch: number | null;
  /** The badge pass and its generations at the read; the PIN step fences them. */
  approverPassId: string | null;
  approverCredentialGen: number | null;
  approverLifecycleGen: number | null;
  factor: BadgeFactor | null;
  pinKind: 'none' | 'personal' | null;
  decidedLevel: AssuranceLevel | null;
  configRevision: number | null;
  grantedAt: number | null;
  grantExpiresAt: number | null;
  usedAt: number | null;
  usedScanId: string | null;
}

interface Raw {
  id: string;
  org_id: string;
  mode: Mode;
  scanner_id: string;
  requester_staff_id: string;
  requester_auth_epoch: number;
  kind: 'act' | 'undo';
  request_hash: string;
  summary_hash: string;
  binding_hash: string;
  receipt: string;
  needs: 'manager' | 'desk';
  state: OverrideState;
  created_at: number;
  expires_at: number;
  pin_expires_at: number | null;
  approver_staff_id: string | null;
  approver_badge_id: string | null;
  approver_auth_epoch: number | null;
  approver_pass_id: string | null;
  approver_credential_gen: number | null;
  approver_lifecycle_gen: number | null;
  factor: BadgeFactor | null;
  pin_kind: 'none' | 'personal' | null;
  decided_level: AssuranceLevel | null;
  config_revision: number | null;
  granted_at: number | null;
  grant_expires_at: number | null;
  used_at: number | null;
  used_scan_id: string | null;
}

const toRow = (r: Raw): OverrideRow => ({
  id: r.id,
  orgId: r.org_id,
  mode: r.mode,
  scannerId: r.scanner_id,
  requesterStaffId: r.requester_staff_id,
  requesterAuthEpoch: r.requester_auth_epoch,
  kind: r.kind,
  requestHash: r.request_hash,
  summaryHash: r.summary_hash,
  bindingHash: r.binding_hash,
  receipt: r.receipt,
  needs: r.needs,
  state: r.state,
  createdAt: r.created_at,
  expiresAt: r.expires_at,
  pinExpiresAt: r.pin_expires_at,
  approverStaffId: r.approver_staff_id,
  approverBadgeId: r.approver_badge_id,
  approverAuthEpoch: r.approver_auth_epoch,
  approverPassId: r.approver_pass_id,
  approverCredentialGen: r.approver_credential_gen,
  approverLifecycleGen: r.approver_lifecycle_gen,
  factor: r.factor,
  pinKind: r.pin_kind,
  decidedLevel: r.decided_level,
  configRevision: r.config_revision,
  grantedAt: r.granted_at,
  grantExpiresAt: r.grant_expires_at,
  usedAt: r.used_at,
  usedScanId: r.used_scan_id,
});

export interface NewOverride {
  id: string;
  orgId: string;
  mode: Mode;
  scannerId: string;
  requesterStaffId: string;
  kind: 'act' | 'undo';
  requestHash: string;
  summaryHash: string;
  bindingHash: string;
  receipt: string;
  /** The rendered summary as JSON: what the approver was shown. */
  summary: string;
  needs: 'manager' | 'desk';
  now: number;
  ttlMs: number;
}

/** Opens an override for the requester's device; the requester's epoch is read in the same statement. */
export async function insertOverride(db: D1Database, o: NewOverride): Promise<void> {
  await run(
    db,
    `INSERT INTO scan_overrides
       (id, org_id, mode, scanner_id, requester_staff_id, requester_auth_epoch, kind, request_hash, summary_hash,
        binding_hash, receipt, summary, needs, state, created_at, expires_at)
     SELECT ?, ?, ?, ?, s.id, s.auth_epoch, ?, ?, ?, ?, ?, ?, ?, 'open', ?, ?
     FROM scan_staff s WHERE s.id = ? AND s.org_id = ? AND s.disabled_at IS NULL AND ${staffUsableSql(o.mode, 's')}`,
    [
      o.id,
      o.orgId,
      o.mode,
      o.scannerId,
      o.kind,
      o.requestHash,
      o.summaryHash,
      o.bindingHash,
      o.receipt,
      o.summary,
      o.needs,
      o.now,
      o.now + o.ttlMs,
      o.requesterStaffId,
      o.orgId,
    ],
  );
}

export async function getOverride(
  db: D1Database,
  orgId: string,
  mode: Mode,
  id: string,
): Promise<OverrideRow | null> {
  const row = await first<Raw>(
    db,
    'SELECT * FROM scan_overrides WHERE id = ? AND org_id = ? AND mode = ?',
    [id, orgId, mode],
  );
  return row ? toRow(row) : null;
}

/** Grants an approver has given since `since`, spent or not: the per-approver hourly cap counts them. */
export async function approverGrantsSince(
  db: D1Database,
  orgId: string,
  approverStaffId: string,
  since: number,
): Promise<number> {
  const row = await first<{ n: number }>(
    db,
    `SELECT count(*) AS n FROM scan_overrides
     WHERE org_id = ? AND approver_staff_id = ? AND granted_at >= ?`,
    [orgId, approverStaffId, since],
  );
  return row?.n ?? 0;
}

/** Grants each approver in the org has given since `since`, in one read. Approvers with none are absent. */
export async function approverGrantCountsSince(
  db: D1Database,
  orgId: string,
  since: number,
): Promise<Map<string, number>> {
  const rows = await all<{ staff_id: string; n: number }>(
    db,
    `SELECT approver_staff_id AS staff_id, count(*) AS n FROM scan_overrides
     WHERE org_id = ? AND approver_staff_id IS NOT NULL AND granted_at >= ?
     GROUP BY approver_staff_id`,
    [orgId, since],
  );
  return new Map(rows.map((r) => [r.staff_id, r.n]));
}

/** The holder's full name for the summary; null when the pass has no owner. */
export async function holderNameOf(
  db: D1Database,
  orgId: string,
  mode: Mode,
  passId: string,
): Promise<string | null> {
  const row = await first<{ name: string | null }>(
    db,
    `SELECT u.name AS name FROM passes p JOIN users u ON u.id = p.owner_user_id
     WHERE p.id = ? AND p.org_id = ? AND p.mode = ?`,
    [passId, orgId, mode],
  );
  return row?.name ?? null;
}

/** Grants this approver gave on this device since `since` with a static factor (code, printed, Basic tag). */
export async function staticGrantsSince(
  db: D1Database,
  orgId: string,
  approverStaffId: string,
  scannerId: string,
  since: number,
): Promise<number> {
  const row = await first<{ n: number }>(
    db,
    `SELECT count(*) AS n FROM scan_overrides
     WHERE org_id = ? AND approver_staff_id = ? AND scanner_id = ? AND granted_at >= ?
       AND factor IN ('static', 'printed', 'basic-nfc')`,
    [orgId, approverStaffId, scannerId, since],
  );
  return row?.n ?? 0;
}

/** Overrides that ended (used, lapsed or abandoned) before `before` go; one still open or granted never does. */
export async function deleteOverridesBefore(db: D1Database, before: number): Promise<number> {
  const result = await run(
    db,
    `DELETE FROM scan_overrides
     WHERE expires_at < ? AND (state IN ('open', 'pin') OR (state = 'granted' AND grant_expires_at < ?)
       OR state = 'used')`,
    [before, before],
  );
  return result.changes;
}

/** What the approver's own receipt and "Not me" need: who holds the badge, and what was approved. */
export interface OverrideReceipt {
  orgId: string;
  mode: Mode;
  badgeId: string;
  passId: string;
  staffId: string;
  receipt: string;
  grantedAt: number | null;
  badgeEndedAt: number | null;
  ownerUserId: string | null;
  holderEmail: string | null;
  requester: string;
  scanCode: string | null;
  /** The requester's device. */
  scannerId: string;
}

export async function receiptOf(
  db: D1Database,
  overrideId: string,
): Promise<OverrideReceipt | null> {
  const r = await first<{
    org_id: string;
    mode: Mode;
    badge_id: string;
    pass_id: string;
    staff_id: string;
    receipt: string;
    granted_at: number | null;
    ended_at: number | null;
    owner_user_id: string | null;
    holder_email: string | null;
    requester: string;
    scan_code: string | null;
    scanner_id: string;
  }>(
    db,
    `SELECT o.org_id, o.mode, b.id AS badge_id, b.pass_id, o.approver_staff_id AS staff_id, o.receipt,
            o.granted_at, b.ended_at, p.owner_user_id, p.holder_email, rs.name AS requester, p.scan_code, o.scanner_id
     FROM scan_overrides o
     JOIN scan_staff_badges b ON b.id = o.approver_badge_id
     JOIN passes p ON p.id = b.pass_id
     JOIN scan_staff rs ON rs.id = o.requester_staff_id
     WHERE o.id = ? AND o.approver_staff_id IS NOT NULL AND o.granted_at IS NOT NULL`,
    [overrideId],
  );
  return r
    ? {
        orgId: r.org_id,
        mode: r.mode,
        badgeId: r.badge_id,
        passId: r.pass_id,
        staffId: r.staff_id,
        receipt: r.receipt,
        grantedAt: r.granted_at,
        badgeEndedAt: r.ended_at,
        ownerUserId: r.owner_user_id,
        holderEmail: r.holder_email,
        requester: r.requester,
        scanCode: r.scan_code,
        scannerId: r.scanner_id,
      }
    : null;
}
