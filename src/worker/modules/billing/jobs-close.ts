import type { JobOf } from '../../jobs/types.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { tickOrgs } from './repo-period-due.ts';
import { closeOne } from './service-close.ts';

/** `billing.close`: closes the org's oldest open period when it is due. */
export async function handleBillingClose(
  job: JobOf<'billing.close'>,
  ctx: ServiceContext,
): Promise<void> {
  await closeOne(ctx, job.orgId);
}

/** The minute hook: one read, then one `billing.close` job per org with a close or a period to seed. */
export async function billingTick(ctx: ServiceContext): Promise<void> {
  for (const orgId of await tickOrgs(ctx.env.DB, ctx.clock.now()))
    await ctx.env.JOBS.send({ kind: 'billing.close', orgId });
}
