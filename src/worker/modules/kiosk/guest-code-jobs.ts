import type { ServiceContext } from '../../platform/service-context.ts';
import { retireExpiredGuestRows } from '../quad-codes/repo-guest.ts';

const BATCH = 500;

/** Expired guest rows are retired (the code stays reserved); lookups already ignore them. */
export async function sweepGuestCodes(ctx: ServiceContext): Promise<void> {
  const now = ctx.clock.now();
  while ((await retireExpiredGuestRows(ctx.env.DB, now, BATCH)) === BATCH);
}
