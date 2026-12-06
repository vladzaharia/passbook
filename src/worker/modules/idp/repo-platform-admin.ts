import { all, chunk, first, placeholders, run, stmt } from '../../platform/db.ts';
import { markDirty } from './repo-dirty.ts';

export type GroupMark = 'added' | 'removed' | null;

export interface AdminGrantRow {
  id: string;
  user_id: string;
  created_at: number;
  revoked_at: number | null;
  idp_group: GroupMark;
}

const COLUMNS = 'id, user_id, created_at, revoked_at, idp_group';

export const liveAdminGrant = (db: D1Database, userId: string) =>
  first<AdminGrantRow>(
    db,
    `SELECT ${COLUMNS} FROM platform_role_grants WHERE user_id = ? AND role = 'platform_admin' AND revoked_at IS NULL`,
    [userId],
  );

/** Revoked grants whose group removal is still owed. */
export const owedGroupRemoval = (db: D1Database, userId: string) =>
  all<AdminGrantRow>(
    db,
    `SELECT ${COLUMNS} FROM platform_role_grants
     WHERE user_id = ? AND role = 'platform_admin' AND revoked_at IS NOT NULL AND idp_group = 'added'`,
    [userId],
  );

export const markGroup = (db: D1Database, id: string, mark: Exclude<GroupMark, null>) =>
  run(db, 'UPDATE platform_role_grants SET idp_group = ? WHERE id = ?', [mark, id]);

/** The group mark and the grant in one statement, so a retry never leaves a half-written row. */
export const insertAdminGrantStmt = (
  db: D1Database,
  g: { id: string; userId: string; grantedBy: string; now: number },
) =>
  stmt(
    db,
    `INSERT INTO platform_role_grants (id, user_id, role, granted_by, created_at)
     VALUES (?, ?, 'platform_admin', ?, ?)`,
    [g.id, g.userId, g.grantedBy, g.now],
  );

/** Revoked grants whose Polaris ID group removal is owed, for people with no live grant: one row per account. */
export const owedRemovals = (db: D1Database, limit = 500) =>
  all<{ id: string; user_id: string; subject: string }>(
    db,
    `SELECT g.id, g.user_id, a.subject FROM platform_role_grants g
     JOIN auth_identities a ON a.user_id = g.user_id AND a.provider = 'pocketid'
     WHERE g.role = 'platform_admin' AND g.revoked_at IS NOT NULL AND g.idp_group = 'added'
       AND NOT EXISTS (SELECT 1 FROM platform_role_grants l
         WHERE l.user_id = g.user_id AND l.role = 'platform_admin' AND l.revoked_at IS NULL)
     ORDER BY g.revoked_at, g.id, a.subject LIMIT ?`,
    [limit],
  );

/** Every Polaris ID subject of a live holder, to tell the group's other members from PassBook's. */
export const adminSubjects = async (db: D1Database): Promise<string[]> =>
  (
    await all<{ subject: string }>(
      db,
      `SELECT a.subject FROM platform_role_grants g
       JOIN users u ON u.id = g.user_id AND u.status = 'active'
       JOIN auth_identities a ON a.user_id = g.user_id AND a.provider = 'pocketid'
       WHERE g.role = 'platform_admin' AND g.revoked_at IS NULL`,
    )
  ).map((r) => r.subject);

/** Name and email of the accounts behind these Polaris ID subjects, one query a chunk. */
export async function peopleOfSubjects(
  db: D1Database,
  subjects: string[],
): Promise<Map<string, { userId: string; name: string | null; email: string | null }>> {
  const out = new Map<string, { userId: string; name: string | null; email: string | null }>();
  for (const part of chunk(subjects))
    for (const r of await all<{
      subject: string;
      user_id: string;
      name: string | null;
      email: string | null;
    }>(
      db,
      `SELECT a.subject, a.user_id, u.name AS name, u.primary_email AS email FROM auth_identities a
       JOIN users u ON u.id = a.user_id
       WHERE a.provider = 'pocketid' AND a.subject IN (${placeholders(part.length)})`,
      part,
    ))
      out.set(r.subject, { userId: r.user_id, name: r.name, email: r.email });
  return out;
}

/** Live holders with their Polaris ID accounts, a page of them: the PassBook half of the member list. */
export const adminMembers = (db: D1Database, limit: number, offset: number) =>
  all<{
    user_id: string;
    subject: string;
    created_at: number;
    idp_group: GroupMark;
    name: string | null;
    email: string | null;
  }>(
    db,
    `SELECT g.user_id, a.subject, g.created_at, g.idp_group, u.name AS name, u.primary_email AS email
     FROM platform_role_grants g
     JOIN users u ON u.id = g.user_id AND u.status = 'active'
     JOIN auth_identities a ON a.user_id = g.user_id AND a.provider = 'pocketid'
     WHERE g.role = 'platform_admin' AND g.revoked_at IS NULL
     ORDER BY g.created_at, a.subject LIMIT ? OFFSET ?`,
    [limit, offset],
  );

/** Primary emails of every active platform admin. */
export const adminEmails = async (db: D1Database): Promise<string[]> =>
  (
    await all<{ email: string }>(
      db,
      `SELECT DISTINCT u.primary_email AS email FROM platform_role_grants g
       JOIN users u ON u.id = g.user_id AND u.status = 'active'
       WHERE g.role = 'platform_admin' AND g.revoked_at IS NULL AND u.primary_email NOT LIKE '%.invalid'`,
    )
  ).map((r) => r.email);

/** A user's primary email, or null. */
export const emailOfUser = async (db: D1Database, userId: string): Promise<string | null> =>
  (
    await first<{ email: string }>(db, 'SELECT primary_email AS email FROM users WHERE id = ?', [
      userId,
    ])
  )?.email ?? null;

/** The Polaris ID subject a user last signed in with, only when they have exactly one and have used it. */
export async function signedInSubjects(
  db: D1Database,
  userId: string,
): Promise<{ subject: string; used: boolean }[]> {
  return (
    await all<{ subject: string; last_used_at: number | null }>(
      db,
      "SELECT subject, last_used_at FROM auth_identities WHERE provider = 'pocketid' AND user_id = ? ORDER BY subject",
      [userId],
    )
  ).map((r) => ({ subject: r.subject, used: r.last_used_at !== null }));
}

/** True while the sign-in roles of a user still name admin. */
export const namesAdmin = async (db: D1Database, userId: string): Promise<boolean> =>
  (await first(db, `SELECT 1 FROM users WHERE id = ? AND last_roles LIKE '%"admin"%'`, [
    userId,
  ])) !== null;

/** Queues a drain for every Polaris ID subject of a user: an admin grant or revoke changes the roles they want. */
export async function markUserDirty(db: D1Database, userId: string): Promise<void> {
  for (const { subject } of await signedInSubjects(db, userId)) await markDirty(db, subject);
}

/** Whether `id` names a PassBook user, so a removal by id is a user's and not a bare Polaris ID subject's. */
export const userExists = async (db: D1Database, id: string): Promise<boolean> =>
  (await first(db, 'SELECT 1 FROM users WHERE id = ?', [id])) !== null;
