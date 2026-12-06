import { callerPrincipal, type PlatformCaller } from '../../platform/actor.ts';
import { grant, jobGrant } from '../../platform/authority.ts';
import { type GrantCond, tenantSql } from '../../platform/authority-cond.ts';
import { writePart } from '../../platform/authority-include.ts';
import {
  ADMIN_ROLE_DROP,
  ADMIN_ROLE_DROP_JOB,
} from '../../platform/authority-restricted/user-roles.ts';
import { first } from '../../platform/db.ts';
import { AppError, ConflictError } from '../../platform/errors.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { grantedAudit } from '../audit/repo-granted.ts';
import type { AuditEntry } from '../audit/types.ts';

const STALE = 'ADMIN_ROLES_CHANGED';
const ATTEMPTS = 3;

const LIVE = `EXISTS (SELECT 1 FROM platform_role_grants r WHERE r.user_id = ? AND r.role = 'platform_admin' AND r.revoked_at IS NULL)`;
const NO_LIVE = `NOT ${LIVE}`;
// Another active holder who can sign in with Polaris ID, so two removals cannot both end the last one.
const OTHER = `EXISTS (SELECT 1 FROM platform_role_grants o JOIN users u ON u.id = o.user_id AND u.status = 'active'
  WHERE o.role = 'platform_admin' AND o.revoked_at IS NULL AND o.user_id != ?
    AND EXISTS (SELECT 1 FROM auth_identities i WHERE i.user_id = o.user_id AND i.provider = 'pocketid'))`;

export type RevokeAs = { job: 'idp-sync' } | { who: PlatformCaller };

export interface AdminRevoke {
  userId: string;
  by: string;
  /** Refuse to end the last admin who can sign in with Polaris ID. */
  unlessLast: boolean;
  /** Written in the same commit, only when the grant ends. */
  audit?: AuditEntry;
}

export interface AdminRevoked {
  /** A live grant ended in this commit. */
  ended: boolean;
}

/**
 * The post-state the role drop may leave: `last_roles` is valid JSON, names no admin and keeps every other role of
 * `old`, which is what the compare-and-set was read from. Anything else aborts the batch.
 */
export const adminRoleDropPin = (userId: string, old: string): GrantCond =>
  tenantSql(
    `(SELECT COUNT(*) FROM users x WHERE x.id = ? AND json_valid(x.last_roles)
       AND NOT EXISTS (SELECT 1 FROM json_each(x.last_roles) j WHERE j.value = 'admin')
       AND json_array_length(x.last_roles) = (SELECT COUNT(*) FROM json_each(?) p WHERE p.value <> 'admin')
       AND NOT EXISTS (SELECT 1 FROM json_each(?) p WHERE p.value <> 'admin'
         AND p.value NOT IN (SELECT q.value FROM json_each(x.last_roles) q))) = 1`,
    [userId, old, old],
  );

/**
 * Ends the user's platform admin grant and drops `admin` from `last_roles` (which several readers still trust) in one
 * platform grant commit: the revoke, its audit row, the compare-and-set on the roles read and the pin of what it may
 * leave. A retry with no live grant left (the revoke committed, the drop did not) still drops the role. Sessions end
 * after the commit, by the caller, before anything else that can throw.
 */
export async function revokeAdmin(
  ctx: ServiceContext,
  as: RevokeAs,
  r: AdminRevoke,
): Promise<AdminRevoked> {
  const db = ctx.env.DB;
  for (let attempt = 0; attempt < ATTEMPTS; attempt++) {
    const row = await first<{ last_roles: string }>(
      db,
      'SELECT last_roles FROM users WHERE id = ?',
      [r.userId],
    );
    let roles: unknown;
    try {
      roles = JSON.parse(row?.last_roles ?? '[]');
    } catch {
      roles = [];
    }
    const drop = row !== null && Array.isArray(roles) && roles.includes('admin');
    const g =
      'job' in as
        ? jobGrant(ctx, {
            job: as.job,
            purpose: ADMIN_ROLE_DROP_JOB,
            target: r.userId,
            tables: ['users', 'platform_role_grants'],
            codes: { stale: STALE },
          })
        : grant(ctx, {
            purpose: ADMIN_ROLE_DROP,
            principal: callerPrincipal(as.who),
            ...('checks' in as.who ? { checks: as.who.checks } : {}),
            target: r.userId,
            tables: ['users', 'platform_role_grants'],
            codes: { stale: STALE },
          });
    const revokable = tenantSql(
      r.unlessLast ? `${LIVE} AND ${OTHER}` : LIVE,
      r.unlessLast ? [r.userId, r.userId] : [r.userId],
    );
    if (r.audit) grantedAudit(g, ctx, r.audit, [revokable]);
    const [revoke] = g.include(
      writePart(
        `UPDATE platform_role_grants SET revoked_at = ?, revoked_by = ?
         WHERE user_id = ? AND role = 'platform_admin' AND revoked_at IS NULL AND {grant}${
           r.unlessLast ? ` AND ${OTHER}` : ''
         }`,
        [ctx.clock.now(), r.by, r.userId, ...(r.unlessLast ? [r.userId] : [])],
      ),
    );
    if (drop && row) {
      const next = JSON.stringify((roles as unknown[]).filter((x) => x !== 'admin'));
      const none = tenantSql(NO_LIVE, [r.userId]);
      g.update('users', {
        set: { last_roles: next },
        where: { id: r.userId, last_roles: row.last_roles },
        when: [none],
      });
      g.assert('stale', [adminRoleDropPin(r.userId, row.last_roles)], { when: [none] });
    }
    try {
      const results = await g.commit();
      const done = results[g.indexOf(revoke as never)];
      return { ended: (done?.meta.changes ?? 0) > 0 };
    } catch (error) {
      if (!(error instanceof AppError && error.code === STALE)) throw error;
    }
  }
  throw new ConflictError('The roles changed while the admin was removed. Try again.', STALE);
}
