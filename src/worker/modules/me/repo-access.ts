import { all } from '../../platform/db.ts';

export interface AccessOrgRow {
  org_id: string;
  name: string;
  kind: string;
  personal_user_id: string | null;
  preset: string | null;
  roles: string | null;
  at: number;
  sponsored: number;
}
export interface AccessStaffRow {
  org_id: string;
  station: string;
  via: string;
  created_at: number;
}
export interface AccessGrantRow {
  role: string;
  created_at: number;
}

/** The person's own live memberships and staff links, one row per active organization. */
export const myAccessOrgs = (db: D1Database, userId: string) =>
  all<AccessOrgRow>(
    db,
    `SELECT o.id AS org_id, o.name, o.kind, o.personal_user_id, e.preset,
        (SELECT m.roles FROM org_memberships m WHERE m.org_id = o.id AND m.user_id = ?1 AND m.revoked_at IS NULL) AS roles,
        COALESCE((SELECT COALESCE(m.joined_at, m.created_at) FROM org_memberships m WHERE m.org_id = o.id AND m.user_id = ?1 AND m.revoked_at IS NULL),
          (SELECT MIN(s.created_at) FROM scan_staff s WHERE s.org_id = o.id AND s.user_id = ?1 AND s.disabled_at IS NULL),
          (SELECT MIN(s.created_at) FROM scan_staff s JOIN scan_staff_badges b ON b.staff_id = s.id AND b.ended_at IS NULL
            JOIN passes p ON p.id = b.pass_id WHERE s.org_id = o.id AND s.disabled_at IS NULL AND p.owner_user_id = ?1)) AS at,
        EXISTS (SELECT 1 FROM developer_sponsors d WHERE d.org_id = o.id AND d.user_id = ?1 AND d.ended_at IS NULL) AS sponsored
      FROM orgs o LEFT JOIN org_entitlements e ON e.org_id = o.id
      WHERE o.status = 'active' AND (
        EXISTS (SELECT 1 FROM org_memberships m WHERE m.org_id = o.id AND m.user_id = ?1 AND m.revoked_at IS NULL)
        OR EXISTS (SELECT 1 FROM scan_staff s WHERE s.org_id = o.id AND s.user_id = ?1 AND s.disabled_at IS NULL)
        OR EXISTS (SELECT 1 FROM scan_staff s JOIN scan_staff_badges b ON b.staff_id = s.id AND b.ended_at IS NULL
          JOIN passes p ON p.id = b.pass_id WHERE s.org_id = o.id AND s.disabled_at IS NULL AND p.owner_user_id = ?1))
      ORDER BY at, o.id`,
    [userId],
  );

/** Staff rows that are the person's: linked to their account, or signed in with a badge on a pass they own. */
export const myAccessStaff = (db: D1Database, userId: string) =>
  all<AccessStaffRow>(
    db,
    `SELECT s.org_id, s.role AS station, 'link' AS via, s.created_at FROM scan_staff s
      WHERE s.user_id = ?1 AND s.disabled_at IS NULL
     UNION ALL
     SELECT s.org_id, s.role, 'badge', s.created_at FROM scan_staff s
      JOIN scan_staff_badges b ON b.staff_id = s.id AND b.ended_at IS NULL
      JOIN passes p ON p.id = b.pass_id
      WHERE s.disabled_at IS NULL AND p.owner_user_id = ?1`,
    [userId],
  );

export const myAccessGrants = (db: D1Database, userId: string) =>
  all<AccessGrantRow>(
    db,
    'SELECT role, created_at FROM platform_role_grants WHERE user_id = ? AND revoked_at IS NULL',
    [userId],
  );
