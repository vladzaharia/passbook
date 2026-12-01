import type { ServiceContext } from '../../platform/service-context.ts';
import {
  activePersonalOrgId,
  lapsedPersonalOrgId,
  reactivateLapsed,
  suspendLapsed,
} from './repo-personal-lapse.ts';

/**
 * The user's `personal` entitlement ended: their active personal org is suspended (data, membership, passes and
 * keys stay). Nothing happens when they have none or it is not active. True when it moved.
 */
export async function lapsePersonalOrg(ctx: ServiceContext, userId: string): Promise<boolean> {
  const orgId = await activePersonalOrgId(ctx.env.DB, userId);
  if (!orgId || !(await suspendLapsed(ctx, orgId, userId))) return false;
  ctx.log.info('personal.org_lapsed', { userId, orgId });
  return true;
}

/** A PassBook grant stands and its group is seen: an org suspended by a lapse is active again, no other. */
export async function restorePersonalOrg(ctx: ServiceContext, userId: string): Promise<boolean> {
  const orgId = await lapsedPersonalOrgId(ctx.env.DB, userId);
  if (!orgId || !(await reactivateLapsed(ctx, orgId, userId))) return false;
  ctx.log.info('personal.org_restored', { userId, orgId });
  return true;
}
