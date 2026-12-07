import { all, chunk, placeholders } from '../../platform/db.ts';

/** Notes staff wrote about the person's passes: text and time only, never the author. */
export const exportNotes = async (db: D1Database, orgId: string, ids: string[]) => {
  const out: Record<string, unknown>[] = [];
  for (const part of chunk(ids))
    out.push(
      ...(await all<Record<string, unknown>>(
        db,
        `SELECT id, pass_id, body, created_at FROM pass_notes
         WHERE org_id = ? AND pass_id IN (${placeholders(part.length)}) ORDER BY pass_id, created_at, id`,
        [orgId, ...part],
      )),
    );
  return out;
};
