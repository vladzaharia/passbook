import type { JobOf } from '../../jobs/types.ts';
import { entitlementsOf, isEntitled } from '../../platform/entitlements.ts';
import { AppError } from '../../platform/errors.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { disableOwnedForPlan, resumeOwnedForPlan } from './repo-plan.ts';

/**
 * Applies the org's plan to its Live Zapier hooks. It reads the plan as it is now, so a repeated, late or
 * reordered job lands the same state, and a job older than the org's entitlement revision writes nothing
 * (the newer job carries the current plan). Without the connector (`connectors` listing `zapier`) the hooks stop, with
 * it the ones the plan stopped resume. A suspended or closed org is skipped: delivery checks the plan before
 * every send. Any other failure throws and the queue retries.
 */
export async function handleZapierPlan(
  job: JobOf<'zapier.plan'>,
  ctx: ServiceContext,
): Promise<void> {
  const orgId = job.orgId;
  const entitled = isEntitled(await entitlementsOf(ctx, orgId), 'connectors', 'zapier');
  let changed: number;
  try {
    const now = ctx.clock.now();
    changed = entitled
      ? await resumeOwnedForPlan(ctx, orgId, now, job.revision)
      : await disableOwnedForPlan(ctx, orgId, now, job.revision);
  } catch (error) {
    if (error instanceof AppError && error.code === 'ORG_ACCESS_CHANGED') {
      ctx.log.info('zapier.plan_gate_skipped', { orgId, code: 'ZAPIER_PLAN_GATE' });
      return;
    }
    throw error;
  }
  if (changed > 0)
    ctx.log.info(entitled ? 'zapier.hooks_resumed' : 'zapier.hooks_disabled', {
      orgId,
      count: changed,
      code: 'ZAPIER_PLAN_GATE',
    });
}
