import { all, chunk, placeholders } from '../../platform/db.ts';

/** The personal orgs among `orgIds`, each with its owner's name (null when the owner row is gone). */
export async function personalOwners(
  db: D1Database,
  orgIds: string[],
): Promise<Map<string, string | null>> {
  const out = new Map<string, string | null>();
  for (const ids of chunk(orgIds)) {
    const rows = await all<{ id: string; name: string | null }>(
      db,
      `SELECT o.id, u.name FROM orgs o LEFT JOIN users u ON u.id = o.personal_user_id
       WHERE o.personal_user_id IS NOT NULL AND o.id IN (${placeholders(ids.length)})`,
      ids,
    );
    for (const r of rows) out.set(r.id, r.name);
  }
  return out;
}
