import { all, placeholders } from '../../platform/db.ts';

export interface KitTemplateRow {
  id: string;
  name: string;
  /** The pass's own colours, as the template stores them (`rgb(...)` or hex); null when it sets none. */
  bg: string | null;
  fg: string | null;
}

/** The names of the org's own or baked templates a session accepts, in the order given. */
export async function templateNames(
  db: D1Database,
  orgId: string,
  ids: readonly string[],
): Promise<KitTemplateRow[]> {
  if (ids.length === 0) return [];
  const rows = await all<KitTemplateRow>(
    db,
    `SELECT t.id, t.name, json_extract(v.pass_json, '$.backgroundColor') AS bg,
            json_extract(v.pass_json, '$.foregroundColor') AS fg
       FROM templates t
       LEFT JOIN template_versions v ON v.template_id = t.id AND v.version = t.active_version
      WHERE (t.org_id = ? OR t.org_id IS NULL) AND t.status = 'active'
        AND t.id IN (${placeholders(ids.length)})`,
    [orgId, ...ids],
  );
  const byId = new Map(rows.map((r) => [r.id, r]));
  return ids.flatMap((id) => byId.get(id) ?? []);
}

export interface KitApproverRow {
  name: string;
  role: 'desk' | 'manager';
}

/** Active managers, and desk staff when the door lets the desk approve; managers first, then by name. */
export function approverRows(
  db: D1Database,
  orgId: string,
  deskOk: boolean,
): Promise<KitApproverRow[]> {
  return all<KitApproverRow>(
    db,
    `SELECT name, role FROM scan_staff WHERE org_id = ? AND disabled_at IS NULL
       AND role IN ('manager'${deskOk ? ", 'desk'" : ''})
     ORDER BY CASE role WHEN 'manager' THEN 0 ELSE 1 END, name COLLATE NOCASE LIMIT 50`,
    [orgId],
  );
}

/** Names of the scan events a session admits, in the order given. */
export async function eventNames(
  db: D1Database,
  orgId: string,
  ids: readonly string[],
): Promise<string[]> {
  if (ids.length === 0) return [];
  const rows = await all<{ id: string; name: string }>(
    db,
    `SELECT id, name FROM scan_events WHERE org_id = ? AND id IN (${placeholders(ids.length)})`,
    [orgId, ...ids],
  );
  const byId = new Map(rows.map((r) => [r.id, r.name]));
  return ids.flatMap((id) => byId.get(id) ?? []);
}
