import { jobGrant } from '../../platform/authority.ts';
import { exists, tenantSql } from '../../platform/authority-cond.ts';
import { isNotNull } from '../../platform/authority-expr.ts';
import { first } from '../../platform/db.ts';
import type { ServiceContext } from '../../platform/service-context.ts';

const grantOf = (
  ctx: ServiceContext,
  orgId: string,
  name: 'plan_disable' | 'plan_resume',
  tables: ('webhook_endpoints' | 'webhook_deliveries')[],
) =>
  jobGrant(ctx, {
    purpose: `org_mode.job.zapier.${name}`,
    job: 'zapier-plan',
    orgId,
    mode: 'live',
    tables,
  });

/** True at commit while no newer entitlement revision exists: a job of an older plan writes nothing. */
const notStale = (revision: number) =>
  tenantSql(
    'NOT EXISTS (SELECT 1 FROM org_entitlements x WHERE x.org_id = {org} AND x.revision > ?)',
    [revision],
  );

/**
 * The org's plan no longer includes the Zapier connector: its Live owned hooks stop, with their pending deliveries
 * (Test is waived, so Test hooks stay). One grant with one audit row, each conditional on the disable having happened.
 * Returns how many hooks it disabled.
 */
export async function disableOwnedForPlan(
  ctx: ServiceContext,
  orgId: string,
  now: number,
  revision: number,
): Promise<number> {
  const open = await first<{ n: number }>(
    ctx.env.DB,
    `SELECT count(*) AS n FROM webhook_endpoints
     WHERE org_id = ? AND mode = 'live' AND owner_connection_id IS NOT NULL AND status = 'active'`,
    [orgId],
  );
  if (!open || open.n === 0) return 0;
  const mine = {
    status: 'disabled',
    disabled_reason: 'plan',
    disabled_at: now,
    owner_connection_id: isNotNull(),
  };
  const g = grantOf(ctx, orgId, 'plan_disable', ['webhook_endpoints', 'webhook_deliveries']);
  const disabled = g.update('webhook_endpoints', {
    set: {
      status: 'disabled',
      disabled_at: now,
      disabled_reason: 'plan',
      lane_token: null,
      lane_until: null,
    },
    where: { status: 'active', owner_connection_id: isNotNull() },
    when: [notStale(revision)],
    returning: ['id'],
  });
  g.update('webhook_deliveries', {
    set: { state: 'cancelled', finished_at: now, last_error: 'PLAN' },
    where: { state: 'pending' },
    when: [
      tenantSql(
        `EXISTS (SELECT 1 FROM webhook_endpoints e WHERE e.id = {row}.endpoint_id AND e.org_id = {org}
           AND e.mode = {mode} AND e.status = 'disabled' AND e.disabled_reason = 'plan'
           AND e.disabled_at = ? AND e.owner_connection_id IS NOT NULL)`,
        [now],
      ),
    ],
  });
  g.audit(
    {
      at: now,
      orgId,
      actorType: 'system',
      actorId: 'zapier-plan',
      action: 'zapier.hooks_disabled',
      targetType: 'org',
      targetId: orgId,
      requestId: null,
      ipPrefix: null,
      detail: JSON.stringify({ reason: 'plan', count: open.n }),
    },
    [exists('webhook_endpoints', mine)],
  );
  const results = await g.commit();
  return results[g.indexOf(disabled)]?.results.length ?? 0;
}

/**
 * The plan includes the connector again: the Live hooks it disabled come back, and only those (a revoked key or a
 * dead receiver stays off), and only while their connection still holds an open Live key. Counters start over.
 */
export async function resumeOwnedForPlan(
  ctx: ServiceContext,
  orgId: string,
  now: number,
  revision: number,
): Promise<number> {
  const g = grantOf(ctx, orgId, 'plan_resume', ['webhook_endpoints']);
  const resumed = g.update('webhook_endpoints', {
    set: {
      status: 'active',
      disabled_at: null,
      disabled_reason: null,
      consecutive_failures: 0,
      failing_since: null,
    },
    where: { status: 'disabled', disabled_reason: 'plan', owner_connection_id: isNotNull() },
    when: [
      notStale(revision),
      tenantSql(
        `EXISTS (SELECT 1 FROM api_key_connections b JOIN api_keys k ON k.id = b.key_id
           WHERE b.connection_id = {row}.owner_connection_id AND k.org_id = {org} AND k.mode = {mode}
             AND k.revoked_at IS NULL AND k.retire_at IS NULL AND (k.expires_at IS NULL OR k.expires_at > ?))`,
        [now],
      ),
    ],
    returning: ['id'],
  });
  const results = await g.commit();
  return results[g.indexOf(resumed)]?.results.length ?? 0;
}
