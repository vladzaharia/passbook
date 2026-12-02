import type { ServiceContext } from '../../platform/service-context.ts';

const SEND_ATTEMPTS = 3;

/**
 * Called when an org's plan changed (at entitlement `revision`): queues the job that stops or resumes its Live Zapier hooks (`handleZapierPlan`
 * reads the plan then). Three failed sends are logged, never thrown: the plan change stands, and delivery checks
 * the plan again before every send.
 */
export async function queueZapierPlan(
  ctx: ServiceContext,
  orgId: string,
  revision: number,
): Promise<void> {
  for (let attempt = 1; ; attempt++) {
    try {
      await ctx.env.JOBS.send({ kind: 'zapier.plan', orgId, revision });
      return;
    } catch (error) {
      if (attempt < SEND_ATTEMPTS) continue;
      ctx.log.error('zapier.plan_gate_failed', { orgId, code: 'ZAPIER_PLAN_GATE', error });
      return;
    }
  }
}
