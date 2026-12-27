import { stmt } from '../../platform/db.ts';

/** Must immediately follow insertUserStmt. A losing email claim must not attach to its winner. */
export function insertNewPersonStmt(
  db: D1Database,
  person: { id: string; userId: string; email: string; now: number },
) {
  return stmt(
    db,
    `INSERT INTO people (id, user_id, created_at, updated_at)
     SELECT ?, (SELECT id FROM users WHERE id = ? AND primary_email = ? AND status = 'active'), ?, ?
     WHERE changes() = 1`,
    [person.id, person.userId, person.email, person.now, person.now],
  );
}
