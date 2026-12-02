import type { EntitlementValues } from '../../../shared/channels.ts';
import { isEntitled } from '../../platform/entitlements.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { disableOwnedForPlan, resumeOwnedForPlan } from './repo-plan.ts';

/**
 * Called when an org's plan changed. Without the Zapier connector (`connectors` listing `zapier`) its Live owned
 * hooks are disabled, and with it again the ones the plan disabled resume. A failure is logged, never thrown: the
 * plan change stands, and delivery checks the plan again before every send.
 */
export async function applyZapierPlan(
  ctx: ServiceContext,
  orgId: string,
  after: EntitlementValues,
): Promise<void> {
  try {
    const now = ctx.clock.now();
    const entitled = isEntitled(after, 'connectors', 'zapier');
    const changed = entitled
      ? await resumeOwnedForPlan(ctx.env.DB, orgId, now)
      : await disableOwnedForPlan(ctx.env.DB, orgId, now);
    if (changed > 0)
      ctx.log.info(entitled ? 'zapier.hooks_resumed' : 'zapier.hooks_disabled', {
        orgId,
        count: changed,
        code: 'ZAPIER_PLAN_GATE',
      });
  } catch {
    ctx.log.error('zapier.plan_gate_failed', { orgId, code: 'ZAPIER_PLAN_GATE' });
  }
}
