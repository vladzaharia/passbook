import { first } from './db.ts';

/** The org id of the person's personal org (any status), or null. */
export async function ownPersonalOrgId(db: D1Database, userId: string): Promise<string | null> {
  const row = await first<{ id: string }>(db, 'SELECT id FROM orgs WHERE personal_user_id = ?1', [
    userId,
  ]);
  return row?.id ?? null;
}
