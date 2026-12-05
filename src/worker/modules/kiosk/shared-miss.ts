import { bump } from '../../platform/counters.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import type { ScanActor } from '../scan/guard.ts';
import { refuseOverCap } from '../scan/misses.ts';
import { missCounterKey } from '../scan/repo-miss-authority.ts';

/** The scan miss window (`misses.ts`): 10 minutes, fixed. */
const WINDOW_MS = 10 * 60_000;

const windowOf = (now: number) => now - (now % WINDOW_MS);

/**
 * Takes a miss on the device's scan counter, which Find me shares, before any lookup. Past the scan's
 * cap the answer is its own 429 whether the guest exists or not; the miss is given back first.
 * Returns the instant of the reservation, which names the window a refund must give back to.
 */
export async function reserveSharedMiss(ctx: ServiceContext, actor: ScanActor): Promise<number> {
  const now = ctx.clock.now();
  const key = missCounterKey(actor);
  const count = await bump(ctx.env.DB, key, windowOf(now));
  try {
    refuseOverCap({ count: count - 1 }, now);
  } catch (error) {
    await bump(ctx.env.DB, key, windowOf(now), -1);
    throw error;
  }
  return now;
}

/** A hit gives the reservation back. */
export async function refundSharedMiss(
  ctx: ServiceContext,
  actor: ScanActor,
  at: number,
): Promise<void> {
  await bump(ctx.env.DB, missCounterKey(actor), windowOf(at), -1);
}
