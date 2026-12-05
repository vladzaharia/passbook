import { first } from '../../platform/db.ts';

/** The purpose of a program of this org and mode, or null when there is none. */
export async function programPurpose(
  db: D1Database,
  orgId: string,
  mode: string,
  id: string,
): Promise<string | null> {
  const row = await first<{ purpose: string }>(
    db,
    'SELECT purpose FROM nfc_tag_programs WHERE id = ? AND org_id = ? AND mode = ?',
    [id, orgId, mode],
  );
  return row?.purpose ?? null;
}
