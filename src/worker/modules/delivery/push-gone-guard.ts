import type { ServiceContext } from '../../platform/service-context.ts';
import { addToCounter, readCounter } from './repo-email-queue.ts';

const HOUR = 3_600_000;
const MIN_SAMPLE = 50;
const SPIKE_SHARE = 0.2;

/**
 * Counts this push's results into the hour's platform tally and says whether the hour looks like a
 * mass misreport: at least 20% `gone` of 50 or more results. During a spike registrations are kept;
 * a token that is really dead is reported gone again by a later push and dropped then.
 */
export async function goneSpike(
  ctx: ServiceContext,
  results: { total: number; gone: number },
): Promise<boolean> {
  const now = ctx.clock.now();
  const window = now - (now % HOUR);
  const db = ctx.env.DB;
  await addToCounter(db, 'push-results', window, results.total);
  await addToCounter(db, 'push-gone', window, results.gone);
  const [total, gone] = await Promise.all([
    readCounter(db, 'push-results', window),
    readCounter(db, 'push-gone', window),
  ]);
  const spike = total >= MIN_SAMPLE && gone / total >= SPIKE_SHARE;
  if (spike) ctx.log.error('push.gone_spike', { code: 'PUSH_GONE_SPIKE', total, gone });
  return spike;
}
