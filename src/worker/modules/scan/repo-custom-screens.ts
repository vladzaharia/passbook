import { first } from '../../platform/db.ts';

/** Whether any active template of the org carries a custom scan screen (`scan.display`) in its active version. */
export async function usesCustomScreen(db: D1Database, orgId: string): Promise<boolean> {
  const row = await first(
    db,
    `SELECT 1 AS used FROM templates t
     JOIN template_versions v ON v.template_id = t.id AND v.version = t.active_version
     WHERE t.org_id = ? AND t.status = 'active' AND json_type(v.manifest, '$.scan.display') = 'object'
     LIMIT 1`,
    [orgId],
  );
  return row !== null;
}
