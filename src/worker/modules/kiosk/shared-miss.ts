import { bump } from '../../platform/counters.ts';
import { first } from '../../platform/db.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import type { ScanActor } from '../scan/guard.ts';
import { refuseOverCap } from '../scan/misses.ts';
import { missCounterKey } from '../scan/repo-miss-authority.ts';

/** The scan miss window (`misses.ts`): 10 minutes, fixed. */
const WINDOW_MS = 10 * 60_000;

const windowOf = (now: number) => now - (now % WINDOW_MS);

/**
 * The device's scan miss counter, which Find me shares: past 30 in the window the answer is the scan's
 * own 429, before any lookup, so a hit and a miss cannot be told apart by it.
 */
export async function refuseOverMissCap(ctx: ServiceContext, actor: ScanActor): Promise<void> {
  const now = ctx.clock.now();
  const row = await first<{ count: number }>(
    ctx.env.DB,
    'SELECT count FROM counters WHERE key = ? AND window_start = ?',
    [missCounterKey(actor), windowOf(now)],
  );
  refuseOverCap(row, now);
}

/** A Find me miss counts on the same counter as a scan miss. */
export async function countSharedMiss(ctx: ServiceContext, actor: ScanActor): Promise<void> {
  await bump(ctx.env.DB, missCounterKey(actor), windowOf(ctx.clock.now()));
}
