import { first } from '../../platform/db.ts';
import { creatorLiveSql, type Fragment, keyLive } from '../../platform/repo-api-key-sql.ts';

/** The creator of a key whose creator is still the admin who made it (the gate's own test), or null. */
export const activeCreatorOfKey = (db: D1Database, keyId: string) =>
  first<{ created_by: string }>(
    db,
    `SELECT k.created_by FROM api_keys k WHERE k.id = ? AND ${creatorLiveSql('k')}`,
    [keyId],
  );

/** The invitation row `alias` was not made by a key, or its creating key is live at `now` (the gate's own `keyLive`). */
function madeByLiveKey(alias: string, now: number): Fragment {
  const live = keyLive('k', now);
  return {
    sql: `(${alias}.created_by_key IS NULL OR EXISTS (SELECT 1 FROM api_keys k
      WHERE k.id = ${alias}.created_by_key AND ${live.sql}))`,
    params: live.params,
  };
}

/** The person who made the invitation row `alias` is still an active platform admin with no open admin or disable drift. */
const madeByAdminSql = (alias: string) =>
  `(${alias}.created_by_user IS NULL OR EXISTS (SELECT 1 FROM users cu WHERE cu.id = ${alias}.created_by_user
    AND cu.status = 'active' AND json_valid(cu.last_roles)
    AND EXISTS (SELECT 1 FROM json_each(cu.last_roles) r WHERE r.value = 'admin')
    AND (${alias}.platform_admin = 0 OR EXISTS (SELECT 1 FROM platform_role_grants cg
      WHERE cg.user_id = cu.id AND cg.role = 'platform_admin' AND cg.revoked_at IS NULL))
    AND NOT EXISTS (SELECT 1 FROM idp_drift d WHERE d.kind IN ('admin_changed', 'disabled_in_idp')
      AND d.resolved_at IS NULL AND (d.user_id = cu.id
        OR d.subject IN (SELECT subject FROM auth_identities WHERE user_id = cu.id)))))`;

/**
 * The platform invitation row `alias` still stands at `now`: its creating key is live, or its creating person is still
 * an active platform admin (a demoted, disabled or drifted sender's invitations and claims grant nothing), and its
 * paired org invitation, when it has one, is still open.
 */
export function platformInviteStands(alias: string, now: number): Fragment {
  const key = madeByLiveKey(alias, now);
  return {
    sql: `(${key.sql} AND ${madeByAdminSql(alias)} AND (${alias}.org_invitation_id IS NULL
      OR EXISTS (SELECT 1 FROM org_invitations oi2 WHERE oi2.id = ${alias}.org_invitation_id
        AND oi2.revoked_at IS NULL AND oi2.accepted_at IS NULL AND oi2.expires_at > ?)))`,
    params: [...key.params, now],
  };
}

/** The creator half of `platformInviteStands`, for an accept that checks the paired org invitation itself. */
export function platformCreatorLive(alias: string, now: number): Fragment {
  const key = madeByLiveKey(alias, now);
  return { sql: `(${key.sql} AND ${madeByAdminSql(alias)})`, params: key.params };
}
