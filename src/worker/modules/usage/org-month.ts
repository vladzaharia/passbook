import { DEFAULT_TIME_ZONE, resolveOrgTimeZone } from '../../../shared/time-zone.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { getOrgSettings } from '../settings/service.ts';
import { periodAt, validZone } from './periods.ts';

/** The `YYYY-MM` month holding `now` in the org's zone (the default zone without a usable one): never UTC. */
export async function orgLocalMonth(
  ctx: ServiceContext,
  orgId: string,
  now: number,
): Promise<string> {
  const wanted = resolveOrgTimeZone((await getOrgSettings(ctx, orgId))['org.timeZone']);
  return periodAt(now, validZone(wanted) ? wanted : DEFAULT_TIME_ZONE).month;
}
