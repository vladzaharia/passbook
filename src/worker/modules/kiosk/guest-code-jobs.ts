import type { ServiceContext } from '../../platform/service-context.ts';
import { deleteExpiredGuestCodes } from './repo-guest-codes.ts';

const BATCH = 500;

/** Expired guest codes are dead weight: lookups already ignore them. */
export async function sweepGuestCodes(ctx: ServiceContext): Promise<void> {
  const now = ctx.clock.now();
  while ((await deleteExpiredGuestCodes(ctx.env.DB, now, BATCH)) === BATCH);
}
