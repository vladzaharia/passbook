import { DEFAULT_TIME_ZONE, resolveOrgTimeZone } from '../../../shared/time-zone.ts';
import { dayRange, localDate } from '../../../shared/zoned.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { getOrgSettings } from '../settings/service.ts';
import { validZone } from '../usage/periods.ts';
import type { ProjectedGrant } from './projection-packs.ts';
import { doorDaysOn } from './repo-projection-event.ts';

/**
 * The projection source for event passes: on each door day an active pass adds its size's scanners and door staff,
 * from local midnight in the org's zone to the next, so the grant expires when the day ends. Source ids start
 * `event:` so `dueOrgs` can tell them from a purchase's.
 */
export async function eventGrants(
  ctx: ServiceContext,
  orgId: string,
  now: number,
): Promise<ProjectedGrant[]> {
  const wanted = resolveOrgTimeZone((await getOrgSettings(ctx, orgId))['org.timeZone']);
  const zone = validZone(wanted) ? wanted : DEFAULT_TIME_ZONE;
  const today = localDate(now, zone);
  const out: ProjectedGrant[] = [];
  for (const r of await doorDaysOn(ctx.env.DB, orgId, today, now)) {
    const [, end] = dayRange(r.day, zone);
    const sourceId = `event:${r.id}:${r.day}`;
    for (const [key, n] of [
      ['scanning.devices', r.scanners],
      ['scanning.staff', r.staff],
    ] as const)
      out.push({ key, kind: 'add', value: String(n), sourceId, expiresAt: end, requires: [] });
  }
  return out;
}
