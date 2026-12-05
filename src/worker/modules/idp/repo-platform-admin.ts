import { all, first, run, stmt } from '../../platform/db.ts';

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

/** Live holders with their Polaris ID accounts: the PassBook half of the member list. */
export const adminMembers = (db: D1Database) =>
  all<{
    user_id: string;
    subject: string;
    created_at: number;
    idp_group: GroupMark;
  }>(
    db,
    `SELECT g.user_id, a.subject, g.created_at, g.idp_group FROM platform_role_grants g
     JOIN users u ON u.id = g.user_id AND u.status = 'active'
     JOIN auth_identities a ON a.user_id = g.user_id AND a.provider = 'pocketid'
     WHERE g.role = 'platform_admin' AND g.revoked_at IS NULL
     ORDER BY g.created_at, a.subject`,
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

/**
 * Ends the live grant unless it is the last one held by an active user, in one statement so two removals cannot
 * both pass the check. True when this call ended it.
 */
export async function revokeUnlessLast(
  db: D1Database,
  g: { userId: string; by: string; now: number },
): Promise<boolean> {
  const result = await stmt(
    db,
    `UPDATE platform_role_grants SET revoked_at = ?, revoked_by = ?
     WHERE user_id = ? AND role = 'platform_admin' AND revoked_at IS NULL
       AND EXISTS (SELECT 1 FROM platform_role_grants o JOIN users u ON u.id = o.user_id AND u.status = 'active'
         WHERE o.role = 'platform_admin' AND o.revoked_at IS NULL AND o.user_id != ?)`,
    [g.now, g.by, g.userId, g.userId],
  ).run();
  return (result.meta.changes ?? 0) > 0;
}
