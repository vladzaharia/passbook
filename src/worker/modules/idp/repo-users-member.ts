import { all, first, run } from '../../platform/db.ts';

export type UsersState = 'pending' | 'confirmed' | 'declined';

export interface UsersMemberRow {
  subject: string;
  user_id: string | null;
  added_at: number;
  state: UsersState;
  refused_at: number | null;
}

const COLUMNS = 'subject, user_id, added_at, state, refused_at';

/** The subjects PassBook added to the Polaris ID `users` group. Only these are ever removed. */
export const usersMemberOf = (db: D1Database, subject: string) =>
  first<UsersMemberRow>(db, `SELECT ${COLUMNS} FROM idp_users_member WHERE subject = ?`, [subject]);

/** A page of the confirmed members with the person's name and email, one query. */
export const usersMembersPage = (db: D1Database, limit: number, offset: number) =>
  all<UsersMemberRow & { name: string | null; email: string | null }>(
    db,
    `SELECT m.subject, m.user_id, m.added_at, m.state, m.refused_at, u.name AS name, u.primary_email AS email
     FROM idp_users_member m LEFT JOIN users u ON u.id = m.user_id
     WHERE m.state = 'confirmed' ORDER BY m.added_at, m.subject LIMIT ? OFFSET ?`,
    [limit, offset],
  );

export const usersMemberOfUser = (db: D1Database, userId: string) =>
  first<UsersMemberRow>(
    db,
    `SELECT ${COLUMNS} FROM idp_users_member WHERE user_id = ? AND state = 'confirmed' LIMIT 1`,
    [userId],
  );

/** Written before the add RPC, so a crash between the add and the confirm still leaves the member ours. */
export const recordUsersPending = (
  db: D1Database,
  subject: string,
  userId: string | null,
  now: number,
) =>
  run(
    db,
    `INSERT INTO idp_users_member (subject, user_id, added_at, state) VALUES (?, ?, ?, 'pending')
     ON CONFLICT (subject) DO UPDATE SET state = 'pending', refused_at = NULL`,
    [subject, userId, now],
  );

export const setUsersState = (db: D1Database, subject: string, state: UsersState) =>
  run(db, 'UPDATE idp_users_member SET state = ?, refused_at = NULL WHERE subject = ?', [
    state,
    subject,
  ]);

export const markUsersRefused = (db: D1Database, subject: string, now: number) =>
  run(db, 'UPDATE idp_users_member SET refused_at = ? WHERE subject = ?', [now, subject]);

export const clearUsersRefused = (db: D1Database, subject: string) =>
  run(db, 'UPDATE idp_users_member SET refused_at = NULL WHERE subject = ?', [subject]);

export const backfillUsersUser = (db: D1Database, subject: string, userId: string) =>
  run(db, 'UPDATE idp_users_member SET user_id = ? WHERE subject = ? AND user_id IS NULL', [
    userId,
    subject,
  ]);

export const forgetUsersMember = (db: D1Database, subject: string) =>
  run(db, 'DELETE FROM idp_users_member WHERE subject = ?', [subject]);
