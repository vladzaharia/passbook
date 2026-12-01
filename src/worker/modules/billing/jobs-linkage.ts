import type { JobOf } from '../../jobs/types.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { runLinkage } from './linkage-detect.ts';

/** `billing.linkage`: refreshes the one-customer-many-orgs findings. */
export async function handleBillingLinkage(
  _job: JobOf<'billing.linkage'>,
  ctx: ServiceContext,
): Promise<void> {
  const found = await runLinkage(ctx);
  ctx.log.info('billing.linkage', { found });
}
