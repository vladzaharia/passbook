import type { ScanRole } from '../../../shared/contracts/scan.ts';
import { type GrantCond, tenantSql } from '../../platform/authority-cond.ts';
import { first } from '../../platform/db.ts';
import { passVisibleSql } from '../scan/repo-pass-visible.ts';

export interface OwnedBadge {
  badgeId: string;
  orgId: string;
  mode: 'live' | 'test';
  passId: string;
  staffName: string;
  role: ScanRole;
  staffPinHash: string;
  badgePinHash: string | null;
  badgePinSetAt: number | null;
  /** When the session was created (ms), for the first-set sign-in check. */
  sessionAt: number | null;
}

/**
 * The active link of `staffId` on a pass the user owns, with the stored PIN hashes. Null when not theirs.
 * With `badgeId` only that link counts (a first set names its link); otherwise a Live link wins.
 */
export async function ownedBadge(
  db: D1Database,
  userId: string,
  staffId: string,
  sessionId: string,
  badgeId?: string,
): Promise<OwnedBadge | null> {
  const row = await first<{
    id: string;
    org_id: string;
    mode: 'live' | 'test';
    pass_id: string;
    name: string;
    role: ScanRole;
    pin_hash: string;
    badge_pin_hash: string | null;
    badge_pin_set_at: number | null;
    session_at: number | null;
  }>(
    db,
    `SELECT b.id, b.org_id, b.mode, b.pass_id, s.name, s.role, s.pin_hash, s.badge_pin_hash, s.badge_pin_set_at,
       (SELECT created_at FROM sessions WHERE id_hash = ? AND user_id = ?) AS session_at
     FROM scan_staff_badges b
     JOIN passes p ON p.id = b.pass_id AND p.org_id = b.org_id
     JOIN scan_staff s ON s.id = b.staff_id AND s.org_id = b.org_id
     JOIN orgs o ON o.id = b.org_id
     WHERE b.staff_id = ? AND p.owner_user_id = ? AND b.ended_at IS NULL AND b.mode = p.mode
       AND ${passVisibleSql('p', {
         credential: 'p.credential_generation',
         lifecycle: 'p.lifecycle_generation',
       })}
       AND s.disabled_at IS NULL AND o.status = 'active'${badgeId !== undefined ? ' AND b.id = ?' : ''}
     ORDER BY (b.mode = 'live') DESC, b.created_at DESC, b.id DESC LIMIT 1`,
    [sessionId, userId, staffId, userId, ...(badgeId !== undefined ? [badgeId] : [])],
  );
  if (!row) return null;
  return {
    badgeId: row.id,
    orgId: row.org_id,
    mode: row.mode,
    passId: row.pass_id,
    staffName: row.name,
    role: row.role,
    staffPinHash: row.pin_hash,
    badgePinHash: row.badge_pin_hash,
    badgePinSetAt: row.badge_pin_set_at,
    sessionAt: row.session_at,
  };
}

/**
 * What must still hold when the write runs, not only when it was read: the pass is active, the person
 * is not disabled, and the PIN hash is the one that was verified (null on a first set).
 */
export const badgePinWrite = (
  passId: string,
  staffId: string,
  verified: string | null,
): GrantCond[] => [
  tenantSql(
    `EXISTS (SELECT 1 FROM passes q WHERE q.id = ? AND q.org_id = {org} AND q.mode = {mode}
       AND q.deleted_at IS NULL AND q.removed_at IS NULL AND q.status = 'active' AND q.test_data_quarantined = 0)
     AND EXISTS (SELECT 1 FROM scan_staff s WHERE s.id = ? AND s.org_id = {org}
       AND s.disabled_at IS NULL AND s.badge_pin_hash IS ?)`,
    [passId, staffId, verified],
  ),
];

/**
 * What must still hold at the first-set write: the link is active, its code is the verified one, still
 * unexpired and issued after the person's last PIN change (a seen code never comes back after a reset).
 */
export const setupCodeHolds = (badgeId: string, verifiedHash: string, now: number): GrantCond =>
  tenantSql(
    `EXISTS (SELECT 1 FROM scan_staff_badges b JOIN scan_staff s ON s.id = b.staff_id AND s.org_id = {org}
       WHERE b.id = ? AND b.org_id = {org} AND b.mode = {mode} AND b.ended_at IS NULL
       AND b.setup_code_hash = ? AND b.setup_expires_at > ?
       AND b.setup_issued_at > COALESCE(s.badge_pin_changed_at, 0))`,
    [badgeId, verifiedHash, now],
  );
