import { personalOrgGrant } from '../../jobs/personal-org.ts';
import { exists } from '../../platform/authority-cond.ts';
import { maxNow } from '../../platform/authority-expr.ts';
import { first } from '../../platform/db.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { grantedAudit } from '../audit/repo-granted.ts';

/** Audit reason on the suspension a lapsed `personal` entitlement places; the one reason a re-grant lifts. */
export const LAPSED_REASON = 'personal.lapsed';

/** The id of the user's personal org while it is active. */
export async function activePersonalOrgId(db: D1Database, userId: string): Promise<string | null> {
  const row = await first<{ id: string }>(
    db,
    "SELECT id FROM orgs WHERE personal_user_id = ? AND status = 'active'",
    [userId],
  );
  return row?.id ?? null;
}

/**
 * The id of the user's personal org when it stands suspended by a lapse: the newest status row of the org is a
 * suspend with the lapse reason. A later admin suspend, reactivation or close has another newest row.
 */
export async function lapsedPersonalOrgId(db: D1Database, userId: string): Promise<string | null> {
  const row = await first<{ id: string }>(
    db,
    `SELECT o.id FROM orgs o
     WHERE o.personal_user_id = ? AND o.status = 'suspended'
       AND (SELECT a.action || ':' || COALESCE(json_extract(a.detail, '$.reason'), '') FROM audit_log a
            WHERE a.org_id = o.id AND a.action IN ('org.suspend', 'org.reactivate')
            ORDER BY a.id DESC LIMIT 1) = 'org.suspend:${LAPSED_REASON}'`,
    [userId],
  );
  return row?.id ?? null;
}

/** `platform.job.personal_org.suspend`: the active org of this owner is suspended, with the lapse reason on its audit row. */
export async function suspendLapsed(
  ctx: ServiceContext,
  orgId: string,
  userId: string,
): Promise<boolean> {
  const g = personalOrgGrant(ctx, 'platform.job.personal_org.suspend');
  g.update('orgs', {
    set: { status: 'suspended', updated_at: maxNow(ctx.clock.now()) },
    where: { id: orgId, personal_user_id: userId, status: 'active' },
    returning: ['id'],
  });
  g.update('sessions', {
    set: { revoked_at: ctx.clock.now() },
    where: { scope_org_id: orgId, revoked_at: null },
    when: [exists('orgs', { id: orgId, status: 'suspended' })],
  });
  grantedAudit(g, ctx, {
    actorType: 'system',
    orgId,
    action: 'org.suspend',
    targetType: 'org',
    targetId: orgId,
    detail: { reason: LAPSED_REASON, personal: true },
  });
  const [moved] = await g.commit();
  return (moved?.results.length ?? 0) > 0;
}

/** `platform.job.personal_org.reactivate`: the lapsed org of this owner is active again. */
export async function reactivateLapsed(
  ctx: ServiceContext,
  orgId: string,
  userId: string,
): Promise<boolean> {
  const g = personalOrgGrant(ctx, 'platform.job.personal_org.reactivate');
  g.update('orgs', {
    set: { status: 'active', updated_at: maxNow(ctx.clock.now()) },
    where: { id: orgId, personal_user_id: userId, status: 'suspended' },
    returning: ['id'],
  });
  grantedAudit(g, ctx, {
    actorType: 'system',
    orgId,
    action: 'org.reactivate',
    targetType: 'org',
    targetId: orgId,
    detail: { reason: 'personal.regranted', personal: true },
  });
  const [moved] = await g.commit();
  return (moved?.results.length ?? 0) > 0;
}
