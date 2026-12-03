import type { AssuranceLevel, BadgeFactor } from '../../../shared/contracts/assurance.ts';
import type { Mode } from '../../../shared/contracts/common.ts';
import { first, run } from '../../platform/db.ts';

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
  needs: 'manager' | 'desk';
  state: OverrideState;
  createdAt: number;
  expiresAt: number;
  pinExpiresAt: number | null;
  approverStaffId: string | null;
  approverBadgeId: string | null;
  approverAuthEpoch: number | null;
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
  needs: 'manager' | 'desk';
  state: OverrideState;
  created_at: number;
  expires_at: number;
  pin_expires_at: number | null;
  approver_staff_id: string | null;
  approver_badge_id: string | null;
  approver_auth_epoch: number | null;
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
  needs: r.needs,
  state: r.state,
  createdAt: r.created_at,
  expiresAt: r.expires_at,
  pinExpiresAt: r.pin_expires_at,
  approverStaffId: r.approver_staff_id,
  approverBadgeId: r.approver_badge_id,
  approverAuthEpoch: r.approver_auth_epoch,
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
        needs, state, created_at, expires_at)
     SELECT ?, ?, ?, ?, s.id, s.auth_epoch, ?, ?, ?, ?, 'open', ?, ?
     FROM scan_staff s WHERE s.id = ? AND s.org_id = ? AND s.disabled_at IS NULL`,
    [
      o.id,
      o.orgId,
      o.mode,
      o.scannerId,
      o.kind,
      o.requestHash,
      o.summaryHash,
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
