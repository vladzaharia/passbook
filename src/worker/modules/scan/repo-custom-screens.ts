import { first } from '../../platform/db.ts';

/** The name of an active template of the org that carries a custom scan screen (`scan.display`) in its active version, else null. */
export async function customScreenTemplate(db: D1Database, orgId: string): Promise<string | null> {
  const row = await first<{ name: string }>(
    db,
    `SELECT t.name AS name FROM templates t
     JOIN template_versions v ON v.template_id = t.id AND v.version = t.active_version
     WHERE t.org_id = ? AND t.status = 'active' AND json_type(v.manifest, '$.scan.display') = 'object'
     ORDER BY t.name LIMIT 1`,
    [orgId],
  );
  return row?.name ?? null;
}
