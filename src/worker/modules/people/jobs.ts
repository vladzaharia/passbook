import type { JobOf } from '../../jobs/types.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { refreshProjection } from './deliveries.ts';
import { firstUse } from './first-use.ts';
import { expireCardDetails } from './repo-card-expiry.ts';
import { readyReceipts } from './repo-first-use.ts';
import { applyAccountPage, readAccountPage } from './repo-reconcile.ts';

export async function reconcilePeople(ctx: ServiceContext): Promise<void> {
  const page = await readAccountPage(ctx);
  if (!page) return;
  const result = await applyAccountPage(ctx, page);
  if (result) ctx.log.info('people.reconciled', result);
}

export async function handleProfileFirstUse(job: JobOf<'profile.first_use'>, ctx: ServiceContext) {
  await firstUse(ctx, job.orgId, job.passId);
}

export async function recoverProfileFirstUse(ctx: ServiceContext) {
  await expireCardDetails(ctx);
  for (const row of await readyReceipts(ctx)) await firstUse(ctx, row.orgId, row.passId);
}
export async function handleProfileRefresh(job: JobOf<'profile.refresh'>, ctx: ServiceContext) {
  await refreshProjection(ctx, job);
}
