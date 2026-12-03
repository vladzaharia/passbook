import type { Grant, GrantedStatement } from '../../platform/authority.ts';
import { first } from '../../platform/db.ts';

/** The setup-code columns of one link, for the check in BO8: the hash is never returned to a client. */
export interface BadgeSetupRow {
  hash: string | null;
  macVersion: number | null;
  issuedAt: number | null;
  expiresAt: number | null;
}

export async function getBadgeSetup(
  db: D1Database,
  orgId: string,
  badgeId: string,
): Promise<BadgeSetupRow | null> {
  const row = await first<{
    setup_code_hash: string | null;
    setup_mac_version: number | null;
    setup_issued_at: number | null;
    setup_expires_at: number | null;
  }>(
    db,
    `SELECT setup_code_hash, setup_mac_version, setup_issued_at, setup_expires_at
     FROM scan_staff_badges WHERE id = ? AND org_id = ?`,
    [badgeId, orgId],
  );
  return row
    ? {
        hash: row.setup_code_hash,
        macVersion: row.setup_mac_version,
        issuedAt: row.setup_issued_at,
        expiresAt: row.setup_expires_at,
      }
    : null;
}

/** When the person's badge PIN hash last changed; null if never. A code must be issued after it. */
export async function getBadgePinChangedAt(
  db: D1Database,
  orgId: string,
  staffId: string,
): Promise<number | null> {
  const row = await first<{ badge_pin_changed_at: number | null }>(
    db,
    'SELECT badge_pin_changed_at FROM scan_staff WHERE id = ? AND org_id = ?',
    [staffId, orgId],
  );
  return row?.badge_pin_changed_at ?? null;
}

/** Whether the person has a code on any link. */
export async function hasSetupCodes(
  db: D1Database,
  orgId: string,
  staffId: string,
): Promise<boolean> {
  const row = await first<{ n: number }>(
    db,
    `SELECT COUNT(*) AS n FROM scan_staff_badges
     WHERE org_id = ? AND staff_id = ? AND setup_code_hash IS NOT NULL`,
    [orgId, staffId],
  );
  return (row?.n ?? 0) > 0;
}

export interface SetupCodeColumns {
  hash: string;
  macVersion: number;
  issuedAt: number;
  expiresAt: number;
  issuedByUserId: string | null;
}

/** Puts a code on an active link, replacing any old one (the old code is dead at once). */
export const addSetupCodeSet = (
  g: Grant,
  input: SetupCodeColumns & { badgeId: string },
): GrantedStatement =>
  g.update('scan_staff_badges', {
    set: {
      setup_code_hash: input.hash,
      setup_mac_version: input.macVersion,
      setup_issued_at: input.issuedAt,
      setup_expires_at: input.expiresAt,
      setup_issued_by_user_id: input.issuedByUserId,
    },
    where: { id: input.badgeId, ended_at: null },
    require: 'one',
  });

/** Clears every code of one person (an admin reset). A person with none changes nothing. */
export const addSetupCodesClear = (g: Grant, input: { staffId: string }): GrantedStatement =>
  g.update('scan_staff_badges', {
    set: {
      setup_code_hash: null,
      setup_mac_version: null,
      setup_issued_at: null,
      setup_expires_at: null,
      setup_issued_by_user_id: null,
    },
    where: { staff_id: input.staffId },
  });
