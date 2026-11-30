import type { ServiceContext } from '../../platform/service-context.ts';
import { closeDays } from './gauge.ts';
import { orgsDueForGauge } from './repo-gauge.ts';

/** Minute hook `usage.tick`: claims a slice of orgs due for the gauge and soft meters and runs `usage.close_day` on each. */
export async function usageTick(ctx: ServiceContext): Promise<void> {
  for (const orgId of await orgsDueForGauge(ctx.env.DB, ctx.clock.now())) {
    try {
      await closeDays(ctx, orgId);
    } catch (error) {
      ctx.log.error('usage.tick_failed', { code: 'USAGE_TICK', orgId, error });
    }
  }
}
