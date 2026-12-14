import type { AssuranceLevel } from '../../../shared/contracts/assurance.ts';
import type { Mode } from '../../../shared/contracts/common.ts';
import type { Grant, GrantedStatement } from '../../platform/authority.ts';
import { all, first } from '../../platform/db.ts';
import { liveBindingSql } from './repo-staff-binding-check.ts';
import { staffUsableSql } from './staff-usable.ts';

/** Whether the badge's pass can send the Manager a receipt and take their "Not me": it needs an address and an owner. */
export async function badgeReachable(db: D1Database, badgeId: string): Promise<boolean> {
  const row = await first<{ ok: number }>(
    db,
    `SELECT 1 AS ok FROM scan_staff_badges b JOIN passes p ON p.id = b.pass_id
     WHERE b.id = ? AND p.holder_email IS NOT NULL AND p.owner_user_id IS NOT NULL`,
    [badgeId],
  );
  return row !== null;
}

/** A disowned link of the pass, with the digest of the pass code at that time and the pass's current code. */
export async function disownedLinkOf(
  db: D1Database,
  passId: string,
): Promise<{ codeHash: string | null; scanCode: string | null } | null> {
  const row = await first<{ h: string | null; c: string | null }>(
    db,
    `SELECT b.disowned_code_hash AS h, p.scan_code AS c FROM scan_staff_badges b
     JOIN passes p ON p.id = b.pass_id
     WHERE b.pass_id = ? AND b.disowned_at IS NOT NULL ORDER BY b.disowned_at DESC LIMIT 1`,
    [passId],
  );
  return row ? { codeHash: row.h, scanCode: row.c } : null;
}

export interface ApprovalRow {
  id: string;
  receipt: string;
  device: string;
  requester: string;
  at: number;
  used: boolean;
  disowned: boolean;
}

/** Recent overrides approved with badges on passes the user owns, newest first. */
export async function approvalsOfOwner(
  db: D1Database,
  userId: string,
  limit: number,
  id?: string,
): Promise<ApprovalRow[]> {
  const rows = await all<{
    id: string;
    receipt: string;
    device: string;
    requester: string;
    granted_at: number;
    used_at: number | null;
    disowned_at: number | null;
  }>(
    db,
    `SELECT o.id, o.receipt, sc.name AS device, rs.name AS requester, o.granted_at, o.used_at, b.disowned_at
     FROM scan_overrides o
     JOIN scan_staff_badges b ON b.id = o.approver_badge_id
     JOIN passes p ON p.id = b.pass_id
     JOIN scanners sc ON sc.id = o.scanner_id
     JOIN scan_staff rs ON rs.id = o.requester_staff_id
     WHERE p.owner_user_id = ? AND o.granted_at IS NOT NULL ${id === undefined ? '' : 'AND o.id = ?'}
     ORDER BY o.granted_at DESC LIMIT ?`,
    [userId, ...(id === undefined ? [] : [id]), limit],
  );
  return rows.map((r) => ({
    id: r.id,
    receipt: r.receipt,
    device: r.device,
    requester: r.requester,
    at: r.granted_at,
    used: r.used_at !== null,
    disowned: r.disowned_at !== null,
  }));
}

/** Marks a just-ended link as disowned with a digest of the pass code then; a trigger clears the person's badge PIN. */
export const addBadgeDisowned = (
  g: Grant,
  input: { id: string; now: number; codeHash: string | null },
): GrantedStatement =>
  g.update('scan_staff_badges', {
    set: { disowned_at: input.now, disowned_code_hash: input.codeHash },
    where: { id: input.id, disowned_at: null },
  });

export interface StaffReceiptRow {
  id: string;
  at: number;
  deviceName: string;
  used: boolean;
  expiresAt: number;
  /** The Manager's own stored line: `action [amount] on device`. */
  receipt: string;
  /** The stored summary JSON; null for a grant made before it was kept. */
  summary: string | null;
  level: AssuranceLevel;
}

/** What the staff member's own badge approved since `since`, newest first. The requester's device name, never the holder's. */
export async function receiptsOfStaff(
  db: D1Database,
  p: { orgId: string; mode: Mode; staffId: string; since: number; limit: number },
): Promise<StaffReceiptRow[]> {
  const rows = await all<{
    id: string;
    granted_at: number;
    device: string;
    used_at: number | null;
    grant_expires_at: number;
    receipt: string;
    summary: string | null;
    decided_level: AssuranceLevel;
  }>(
    db,
    `SELECT o.id, o.granted_at, sc.name AS device, o.used_at, o.grant_expires_at, o.receipt, o.summary, o.decided_level
     FROM scan_overrides o JOIN scanners sc ON sc.id = o.scanner_id
     WHERE o.org_id = ? AND o.mode = ? AND o.approver_staff_id = ? AND o.granted_at >= ?
     ORDER BY o.granted_at DESC, o.id LIMIT ?`,
    [p.orgId, p.mode, p.staffId, p.since, p.limit],
  );
  return rows.map((r) => ({
    id: r.id,
    at: r.granted_at,
    deviceName: r.device,
    used: r.used_at !== null,
    expiresAt: r.grant_expires_at,
    receipt: r.receipt,
    summary: r.summary,
    level: r.decided_level,
  }));
}

/** The staff member's live signed-in devices except `exceptScannerId`: where a receipt rings. */
export async function boundDeviceIds(
  db: D1Database,
  p: { orgId: string; mode: Mode; staffId: string; exceptScannerId: string; now: number },
): Promise<string[]> {
  const live = liveBindingSql('d', 's', p.now);
  const rows = await all<{ id: string }>(
    db,
    `SELECT d.id FROM scanners d JOIN scan_staff s ON s.id = d.staff_id AND s.org_id = d.org_id
     WHERE d.org_id = ? AND d.mode = ? AND d.staff_id = ? AND d.id <> ? AND d.kind = 'device' AND ${staffUsableSql(p.mode, 's')}
       AND d.revoked_at IS NULL AND ${live.sql}
     LIMIT 20`,
    [p.orgId, p.mode, p.staffId, p.exceptScannerId, ...live.params],
  );
  return rows.map((r) => r.id);
}
