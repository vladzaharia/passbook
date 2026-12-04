import { bump } from '../../platform/counters.ts';
import type { ServiceContext } from '../../platform/service-context.ts';

const HOUR = 3_600_000;
const MIN_SAMPLE = 50;
const SPIKE_SHARE = 0.2;

const isSpike = (total: number, gone: number) => total >= MIN_SAMPLE && gone / total >= SPIKE_SHARE;

/**
 * Counts this push's results into the hour's tally for its signing identity and says whether the
 * hour looks like a mass misreport: at least 20% `gone` of 50 or more results. One tally per
 * identity, so one org's bad tokens cannot hold back cleanup for the others. During a spike
 * registrations are kept; a token that is really dead is reported gone again by a later push and
 * dropped then.
 */
export async function goneSpike(
  ctx: ServiceContext,
  identityId: string,
  results: { total: number; gone: number },
): Promise<boolean> {
  const now = ctx.clock.now();
  const window = now - (now % HOUR);
  const [total, gone] = await Promise.all([
    bump(ctx.env.DB, `push-results:${identityId}`, window, results.total),
    bump(ctx.env.DB, `push-gone:${identityId}`, window, results.gone),
  ]);
  const spike = isSpike(total, gone);
  if (spike && !isSpike(total - results.total, gone - results.gone))
    ctx.log.error('push.gone_spike', { code: 'PUSH_GONE_SPIKE', identityId, total, gone });
  return spike;
}
