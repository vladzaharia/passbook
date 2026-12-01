import type { JobOf } from '../../jobs/types.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { runLinkageSlice } from './linkage-detect.ts';

/** `billing.linkage`: refreshes the one-customer-many-orgs findings, one slice of orgs per call, then queues the next. */
export async function handleBillingLinkage(
  job: JobOf<'billing.linkage'>,
  ctx: ServiceContext,
): Promise<void> {
  const since = job.since ?? ctx.clock.now();
  const slice = await runLinkageSlice(ctx, since, job.after ?? '');
  ctx.log.info('billing.linkage', { found: slice.found, done: slice.next === null });
  if (slice.next !== null)
    await ctx.env.JOBS.send({ kind: 'billing.linkage', since, after: slice.next });
}
