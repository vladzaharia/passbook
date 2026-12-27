import type { ServiceContext } from '../../platform/service-context.ts';
import { applyAccountPage, readAccountPage } from './repo-reconcile.ts';

export async function reconcilePeople(ctx: ServiceContext): Promise<void> {
  const page = await readAccountPage(ctx);
  if (!page) return;
  const result = await applyAccountPage(ctx, page);
  if (result) ctx.log.info('people.reconciled', result);
}
