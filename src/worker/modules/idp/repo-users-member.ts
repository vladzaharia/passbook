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

/** The members PassBook added and confirmed, for the members list. */
export const usersMembers = (db: D1Database) =>
  all<UsersMemberRow>(
    db,
    `SELECT ${COLUMNS} FROM idp_users_member WHERE state = 'confirmed' ORDER BY added_at, subject`,
  );

export const usersMemberOfUser = (db: D1Database, userId: string) =>
  first<UsersMemberRow>(
    db,
    `SELECT ${COLUMNS} FROM idp_users_member WHERE user_id = ? AND state != 'declined' LIMIT 1`,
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
