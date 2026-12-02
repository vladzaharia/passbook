import type { ServiceContext } from '../../platform/service-context.ts';
import { claimOrg, earliestOpenDay, releaseOrg, writeGauge } from './repo-gauge.ts';
import { rollupSoftMeters } from './repo-gauge-soft.ts';
import { gaugeUntil, rollupApiCalls } from './soft-meters.ts';

/**
 * Job `usage.close_day` for one org: stores the live-passes gauge for every local day that is not final (a
 * day turns final an hour after it ends) and rolls the soft meters up for the same days. The gauge reads
 * effective span ends, so it does not depend on `usage.close_spans` having run. Idempotent. Returns false when
 * another run holds the org.
 */
export async function closeDays(ctx: ServiceContext, orgId: string): Promise<boolean> {
  const db = ctx.env.DB;
  const now = ctx.clock.now();
  const lease = await claimOrg(db, orgId, now);
  if (lease === null) return false;
  try {
    const since = await earliestOpenDay(db, orgId, now);
    if (since !== null) {
      const until = await gaugeUntil(ctx, orgId, since, now);
      await writeGauge(db, orgId, since, until);
      await rollupSoftMeters(db, orgId, since, until);
      await rollupApiCalls(ctx, orgId, since, until);
    }
  } finally {
    await releaseOrg(db, orgId, now, lease);
  }
  return true;
}
