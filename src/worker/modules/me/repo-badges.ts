import type { ScanRole } from '../../../shared/contracts/scan.ts';
import { all } from '../../platform/db.ts';
import { passVisibleSql } from '../scan/repo-pass-visible.ts';

export interface MyBadgeRow {
  badgeId: string;
  staffId: string;
  orgName: string;
  role: ScanRole;
  passId: string;
  pinSet: boolean;
  active: boolean;
}

/** The active badge links on passes the user owns, one row per link, newest first. */
export async function myBadgeRows(db: D1Database, userId: string): Promise<MyBadgeRow[]> {
  const rows = await all<{
    badge_id: string;
    staff_id: string;
    org_name: string;
    role: ScanRole;
    pass_id: string;
    pin_set: number;
    active: number;
  }>(
    db,
    `SELECT b.id AS badge_id, b.staff_id, o.name AS org_name, s.role, b.pass_id,
       s.badge_pin_hash IS NOT NULL AS pin_set,
       (s.disabled_at IS NULL AND o.status = 'active' AND ${passVisibleSql('p', {
         credential: 'p.credential_generation',
         lifecycle: 'p.lifecycle_generation',
       })}) AS active
     FROM scan_staff_badges b
     JOIN passes p ON p.id = b.pass_id AND p.org_id = b.org_id
     JOIN scan_staff s ON s.id = b.staff_id AND s.org_id = b.org_id
     JOIN orgs o ON o.id = b.org_id
     WHERE p.owner_user_id = ? AND b.ended_at IS NULL AND b.mode = p.mode
     ORDER BY b.created_at DESC, b.id DESC
     LIMIT 50`,
    [userId],
  );
  return rows.map((r) => ({
    badgeId: r.badge_id,
    staffId: r.staff_id,
    orgName: r.org_name,
    role: r.role,
    passId: r.pass_id,
    pinSet: r.pin_set === 1,
    active: r.active === 1,
  }));
}
