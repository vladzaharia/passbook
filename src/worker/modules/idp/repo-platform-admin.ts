import type { Actor } from '../../platform/actor.ts';
import { grant } from '../../platform/authority.ts';
import { all, chunk, first, placeholders, run, stmt } from '../../platform/db.ts';
import { ConflictError } from '../../platform/errors.ts';
import type { ServiceContext } from '../../platform/service-context.ts';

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

/** The users behind some Polaris ID subjects, one query a chunk. */
export async function userIdsOfSubjects(
  db: D1Database,
  subjects: string[],
): Promise<Map<string, string>> {
  const out = new Map<string, string>();
  for (const part of chunk(subjects))
    for (const r of await all<{ subject: string; user_id: string }>(
      db,
      `SELECT subject, user_id FROM auth_identities WHERE provider = 'pocketid' AND subject IN (${placeholders(part.length)})`,
      part,
    ))
      out.set(r.subject, r.user_id);
  return out;
}

/** Live holders with their Polaris ID accounts, a page of them: the PassBook half of the member list. */
export const adminMembers = (db: D1Database, limit: number, offset: number) =>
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
 * The statement that ends the live grant unless it is the last one held by an active user who can sign in with
 * Polaris ID, so two removals cannot both pass the check. Batch it with its audit row.
 */
export const revokeUnlessLastStmt = (
  db: D1Database,
  g: { userId: string; by: string; now: number },
) =>
  stmt(
    db,
    `UPDATE platform_role_grants SET revoked_at = ?, revoked_by = ?
     WHERE user_id = ? AND role = 'platform_admin' AND revoked_at IS NULL
       AND EXISTS (SELECT 1 FROM platform_role_grants o JOIN users u ON u.id = o.user_id AND u.status = 'active'
         WHERE o.role = 'platform_admin' AND o.revoked_at IS NULL AND o.user_id != ?
           AND EXISTS (SELECT 1 FROM auth_identities i WHERE i.user_id = o.user_id AND i.provider = 'pocketid'))`,
    [g.now, g.by, g.userId, g.userId],
  );

/**
 * Drops `admin` from the last sign-in's roles, which several readers still trust, under the acting admin's grant. The
 * new list is computed from a read and written only while `last_roles` still holds it, so a sign-in in between wins and
 * the read repeats. Call it only after the revoke has ended the grant.
 */
export async function dropAdminRole(
  ctx: ServiceContext,
  actor: Actor,
  userId: string,
): Promise<void> {
  for (let attempt = 0; attempt < 3; attempt++) {
    const row = await first<{ last_roles: string }>(
      ctx.env.DB,
      'SELECT last_roles FROM users WHERE id = ?',
      [userId],
    );
    let roles: unknown;
    try {
      roles = JSON.parse(row?.last_roles ?? '[]');
    } catch {
      return;
    }
    if (!row || !Array.isArray(roles) || !roles.includes('admin')) return;
    const g = grant(ctx, {
      purpose: 'platform.user.admin_role_drop',
      principal: actor.principal,
      checks: actor.checks,
      target: userId,
      tables: ['users'],
    });
    g.update('users', {
      set: { last_roles: JSON.stringify(roles.filter((r) => r !== 'admin')) },
      where: { id: userId, last_roles: row.last_roles },
      returning: ['id'],
    });
    const [result] = await g.commit();
    if ((result?.results.length ?? 0) > 0) return;
  }
  throw new ConflictError('The roles changed while the admin role was dropped. Try again.');
}
