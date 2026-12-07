import { first } from '../../../platform/db.ts';

export const STANDARD_ORG = `EXISTS (SELECT 1 FROM orgs WHERE id = ? AND kind = 'standard' AND status = 'active' AND personal_user_id IS NULL)`;
export const LIVE_LINK = `EXISTS (SELECT 1 FROM scan_staff WHERE org_id = ? AND user_id = ? AND disabled_at IS NULL)`;
export const STAFF_SLOT = `COALESCE((SELECT CASE json_type(v.value) WHEN 'null' THEN 1
    WHEN 'integer' THEN (SELECT COUNT(*) FROM scan_staff st WHERE st.org_id = ? AND st.disabled_at IS NULL AND st.practice = 0) < CAST(v.value AS INTEGER)
    ELSE 0 END FROM org_entitlement_values v WHERE v.org_id = ? AND v.key = 'scanning.staff'), 0)`;

/** Staff seats in use at an org: live rows, the practice row aside (as `scanning.staff` counts them). */
export async function liveStaffCount(db: D1Database, orgId: string): Promise<number> {
  const row = await first<{ n: number }>(
    db,
    'SELECT COUNT(*) AS n FROM scan_staff WHERE org_id = ? AND disabled_at IS NULL AND practice = 0',
    [orgId],
  );
  return row?.n ?? 0;
}
