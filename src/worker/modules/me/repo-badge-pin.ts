import type { ScanRole } from '../../../shared/contracts/scan.ts';
import { first } from '../../platform/db.ts';

export interface OwnedBadge {
  orgId: string;
  mode: 'live' | 'test';
  passId: string;
  staffName: string;
  role: ScanRole;
  staffPinHash: string;
  badgePinHash: string | null;
  /** When the session was created (ms), for the first-set sign-in check. */
  sessionAt: number | null;
}

/** The active link of `staffId` on a pass the user owns, with the stored PIN hashes. Null when not theirs. */
export async function ownedBadge(
  db: D1Database,
  userId: string,
  staffId: string,
  sessionId: string,
): Promise<OwnedBadge | null> {
  const row = await first<{
    org_id: string;
    mode: 'live' | 'test';
    pass_id: string;
    name: string;
    role: ScanRole;
    pin_hash: string;
    badge_pin_hash: string | null;
    session_at: number | null;
  }>(
    db,
    `SELECT b.org_id, b.mode, b.pass_id, s.name, s.role, s.pin_hash, s.badge_pin_hash,
       (SELECT created_at FROM sessions WHERE id_hash = ? AND user_id = ?) AS session_at
     FROM scan_staff_badges b
     JOIN passes p ON p.id = b.pass_id AND p.org_id = b.org_id
     JOIN scan_staff s ON s.id = b.staff_id AND s.org_id = b.org_id
     JOIN orgs o ON o.id = b.org_id
     WHERE b.staff_id = ? AND p.owner_user_id = ? AND b.ended_at IS NULL AND b.mode = p.mode
       AND s.disabled_at IS NULL AND o.status = 'active'
     ORDER BY b.created_at DESC, b.id DESC LIMIT 1`,
    [sessionId, userId, staffId, userId],
  );
  if (!row) return null;
  return {
    orgId: row.org_id,
    mode: row.mode,
    passId: row.pass_id,
    staffName: row.name,
    role: row.role,
    staffPinHash: row.pin_hash,
    badgePinHash: row.badge_pin_hash,
    sessionAt: row.session_at,
  };
}
