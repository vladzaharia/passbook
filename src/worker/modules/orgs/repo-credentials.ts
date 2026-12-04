import { grant } from '../../platform/authority.ts';
import { exactlyOne } from '../../platform/authority-checks.ts';
import { gte, maxNow } from '../../platform/authority-expr.ts';
import { all } from '../../platform/db.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { grantedAudit } from '../audit/repo-granted.ts';
import type { AuditEntry } from '../audit/types.ts';
import { CLEAR_STAFF_BINDING } from '../scan/staff-binding-clear.ts';
import type { OrgAdmin } from './repo-org-writes.ts';

export interface RevokedCounts {
  keys: number;
  scanners: number;
  invitations: number;
  memberships: number;
  endpoints: number;
}

/** What `revokeOrgCredentialsSince` will touch: the users whose memberships it ends, and the connections to rotate by hand. */
export async function credentialsSince(db: D1Database, orgId: string, since: number) {
  const users = await all<{ user_id: string }>(
    db,
    `SELECT DISTINCT user_id FROM org_memberships WHERE org_id = ? AND created_at >= ? AND revoked_at IS NULL`,
    [orgId, since],
  );
  const connections = await all<{ id: string; name: string }>(
    db,
    `SELECT id, name FROM connections WHERE org_id = ? AND updated_at >= ? ORDER BY name`,
    [orgId, since],
  );
  return { userIds: users.map((u) => u.user_id), connections };
}

/**
 * `platform.org.credentials_revoke`: one batch that ends what a suspended org gained since `since`. Every write
 * is idempotent (`revoked_at IS NULL`), and the batch aborts with `ORG_NOT_SUSPENDED` if the org is not suspended.
 */
export async function revokeOrgCredentialsSince(
  ctx: ServiceContext,
  orgId: string,
  since: number,
  admin: OrgAdmin,
  audit: AuditEntry,
): Promise<RevokedCounts> {
  const now = ctx.clock.now();
  const g = grant(ctx, {
    purpose: 'platform.org.credentials_revoke',
    principal: {
      kind: 'platform',
      userId: admin.userId,
      sessionIdHash: admin.sessionId,
      inactiveOk: true,
    },
    target: orgId,
    checks: [exactlyOne('orgs', { id: orgId, status: 'suspended' })],
    codes: { lineage: 'ORG_NOT_SUSPENDED' },
    tables: ['api_keys', 'scanners', 'org_invitations', 'org_memberships', 'webhook_endpoints'],
  });
  g.add(grantedAudit(g, ctx, audit));
  const open = { org_id: orgId, revoked_at: null };
  g.update('api_keys', {
    set: { revoked_at: now },
    where: { ...open, created_at: gte(since) },
    returning: ['id'],
  });
  g.update('scanners', {
    set: {
      revoked_at: now,
      updated_at: maxNow(now),
      pair_code_hash: null,
      pair_expires_at: null,
      ...CLEAR_STAFF_BINDING,
    },
    where: { ...open, created_at: gte(since) },
    returning: ['id'],
  });
  g.update('org_invitations', {
    set: { revoked_at: now },
    where: { ...open, accepted_at: null, created_at: gte(since) },
    returning: ['id'],
  });
  g.update('org_memberships', {
    set: { revoked_at: now },
    where: { ...open, created_at: gte(since) },
    returning: ['id'],
  });
  g.update('webhook_endpoints', {
    set: { status: 'paused', updated_at: now },
    where: { org_id: orgId, status: 'active', updated_at: gte(since) },
    returning: ['id'],
  });
  const results = await g.commit();
  const n = (i: number) => results.at(i)?.results.length ?? 0;
  return { keys: n(-5), scanners: n(-4), invitations: n(-3), memberships: n(-2), endpoints: n(-1) };
}
