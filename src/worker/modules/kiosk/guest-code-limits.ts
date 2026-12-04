import { DEFAULT_TIME_ZONE, resolveOrgTimeZone } from '../../../shared/time-zone.ts';
import { bump } from '../../platform/counters.ts';
import { AppError, RateLimitedError } from '../../platform/errors.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { getOrgSettings } from '../settings/service.ts';
import { localDate, localMidnight, validZone } from '../usage/periods.ts';

export const ACTOR_ROTATES = 30;
export const ORG_ROTATES_PER_DAY = 500;
// Fixed windows: up to twice the cap (60) can land across a boundary. Accepted; the day cap still bounds it.
const ACTOR_WINDOW_MS = 10 * 60 * 1000;

/**
 * Counts one rotate against the actor (30 per 10 minutes) and the org (500 per local day in its time zone),
 * before anything is written. Throws RATE_LIMITED (429) past either cap.
 * The org cap is shared: one careless actor can spend it for the day, so its trip logs at error to alert.
 */
export async function countGuestCodeRotate(
  ctx: ServiceContext,
  orgId: string,
  actor: { type: string; id: string | null },
): Promise<void> {
  // Every caller of the route holds a session, key or device id; a null id would share one bucket per type.
  if (actor.id === null)
    throw new AppError('GUEST_CODE_ACTOR_MISSING', 500, 'The caller has no id to count against.');
  const now = ctx.clock.now();
  const wanted = resolveOrgTimeZone((await getOrgSettings(ctx, orgId))['org.timeZone']);
  const zone = validZone(wanted) ? wanted : DEFAULT_TIME_ZONE;
  const { y, m, d } = localDate(now, zone);
  const dayStart = localMidnight(y, m, d, zone);
  const dayEnd = localMidnight(y, m, d + 1, zone);
  const actorWindow = now - (now % ACTOR_WINDOW_MS);
  const perActor = await bump(
    ctx.env.DB,
    `guest-code:actor:${orgId}:${actor.type}:${actor.id}`,
    actorWindow,
  );
  if (perActor > ACTOR_ROTATES) {
    ctx.log.warn('guest_code.rate_limited', { code: 'GUEST_CODE_ACTOR_CAP', orgId });
    throw new RateLimitedError(
      Math.ceil((actorWindow + ACTOR_WINDOW_MS - now) / 1000),
      'Too many guest codes replaced. Try again in a few minutes.',
    );
  }
  const perOrg = await bump(ctx.env.DB, `guest-code:org:${orgId}`, dayStart);
  if (perOrg > ORG_ROTATES_PER_DAY) {
    ctx.log.error('guest_code.rate_limited', { code: 'GUEST_CODE_ORG_CAP', orgId });
    throw new RateLimitedError(
      Math.ceil((dayEnd - now) / 1000),
      'Daily guest code limit reached. Try again tomorrow.',
    );
  }
}
