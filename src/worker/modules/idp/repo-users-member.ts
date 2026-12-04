import { all, first, run } from '../../platform/db.ts';

export interface UsersMemberRow {
  subject: string;
  user_id: string | null;
  added_at: number;
}

/** The subjects PassBook added to the Polaris ID `users` group. Only these are ever removed. */
export const usersMemberOf = (db: D1Database, subject: string) =>
  first<UsersMemberRow>(
    db,
    'SELECT subject, user_id, added_at FROM idp_users_member WHERE subject = ?',
    [subject],
  );

export const usersMembers = (db: D1Database) =>
  all<UsersMemberRow>(
    db,
    'SELECT subject, user_id, added_at FROM idp_users_member ORDER BY added_at, subject',
  );

export const usersMemberOfUser = (db: D1Database, userId: string) =>
  first<UsersMemberRow>(
    db,
    'SELECT subject, user_id, added_at FROM idp_users_member WHERE user_id = ? LIMIT 1',
    [userId],
  );

export const recordUsersAdded = (
  db: D1Database,
  subject: string,
  userId: string | null,
  now: number,
) =>
  run(
    db,
    `INSERT INTO idp_users_member (subject, user_id, added_at) VALUES (?, ?, ?)
     ON CONFLICT (subject) DO UPDATE SET user_id = COALESCE(excluded.user_id, user_id)`,
    [subject, userId, now],
  );

export const forgetUsersMember = (db: D1Database, subject: string) =>
  run(db, 'DELETE FROM idp_users_member WHERE subject = ?', [subject]);
