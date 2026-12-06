import { all } from '../../platform/db.ts';

export interface ScreenTemplateRow {
  id: string;
  name: string;
}

const CAP = 100;

/** The named templates that are still active and usable by this org, in name order. */
export function activeTemplatesByIds(db: D1Database, orgId: string, ids: readonly string[]) {
  if (ids.length === 0) return Promise.resolve<ScreenTemplateRow[]>([]);
  const marks = ids.map(() => '?').join(',');
  return all<ScreenTemplateRow>(
    db,
    `SELECT id, name FROM templates WHERE id IN (${marks}) AND status = 'active' AND blueprint = 0
       AND (org_id IS NULL OR org_id = ?) ORDER BY name LIMIT ${CAP}`,
    [...ids, orgId],
  );
}

/** Every active template the org owns, for a door that accepts any pass type. */
export const activeOrgTemplates = (db: D1Database, orgId: string) =>
  all<ScreenTemplateRow>(
    db,
    `SELECT id, name FROM templates WHERE org_id = ? AND status = 'active' AND blueprint = 0
     ORDER BY name LIMIT ${CAP}`,
    [orgId],
  );
