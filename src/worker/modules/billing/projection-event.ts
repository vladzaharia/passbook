import { DEFAULT_TIME_ZONE, resolveOrgTimeZone } from '../../../shared/time-zone.ts';
import { dayRange, localDate } from '../../../shared/zoned.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { getOrgSettings } from '../settings/service.ts';
import { validZone } from '../usage/periods.ts';
import {
  effectGrants,
  type ProjectedGrant,
  parseEffects,
  parseRequires,
} from './projection-packs.ts';
import { doorDaysOn, doorFeatureAddons } from './repo-projection-event.ts';

/**
 * The projection source for event passes: on each door day an active pass adds its size's scanners and door staff and raises the door features of the
 * plan its terms name,
 * from local midnight in the org's zone to the next, so the grant expires when the day ends. Source ids start
 * `event:` so `dueOrgs` can tell them from a purchase's.
 */
export async function eventGrants(
  ctx: ServiceContext,
  orgId: string,
  now: number,
  ranks: ReadonlyMap<string, number>,
): Promise<ProjectedGrant[]> {
  const wanted = resolveOrgTimeZone((await getOrgSettings(ctx, orgId))['org.timeZone']);
  const zone = validZone(wanted) ? wanted : DEFAULT_TIME_ZONE;
  const today = localDate(now, zone);
  const out: ProjectedGrant[] = [];
  const features = new Map<number, Awaited<ReturnType<typeof doorFeatureAddons>>>();
  for (const r of await doorDaysOn(ctx.env.DB, orgId, today, now)) {
    const [, end] = dayRange(r.day, zone);
    const sourceId = `event:${r.id}:${r.day}`;
    for (const [key, n] of [
      ['scanning.devices', r.scanners],
      ['scanning.staff', r.staff],
    ] as const)
      out.push({ key, kind: 'add', value: String(n), sourceId, expiresAt: end, requires: [] });
    if (!features.has(r.version))
      features.set(r.version, await doorFeatureAddons(ctx.env.DB, r.version));
    for (const a of features.get(r.version) ?? []) {
      const effects = parseEffects(a.grants);
      const requires = parseRequires(a.requires);
      if (!effects.success || !requires.success) {
        ctx.log.error('billing.projection_bad_addon', { orgId, code: 'BILLING_ADDON_INVALID' });
        continue;
      }
      out.push(
        ...effectGrants(
          ctx,
          orgId,
          ranks,
          effects.data.filter((e) => e.key.startsWith('scanning.')),
          {
            quantity: 1,
            sourceId,
            expiresAt: end,
            requires: requires.data,
          },
        ),
      );
    }
  }
  return out;
}
