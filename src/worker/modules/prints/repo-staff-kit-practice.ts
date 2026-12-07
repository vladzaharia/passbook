import { all, placeholders } from '../../platform/db.ts';

/** The template each of these passes was issued on. */
export async function passTemplates(
  db: D1Database,
  orgId: string,
  passIds: readonly string[],
): Promise<{ id: string; template_id: string }[]> {
  if (passIds.length === 0) return [];
  return all(
    db,
    `SELECT id, template_id FROM passes WHERE org_id = ? AND id IN (${placeholders(passIds.length)})`,
    [orgId, ...passIds],
  );
}
