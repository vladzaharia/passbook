import { dayRange, localDate } from '../../../shared/zoned.ts';
import { bump } from '../../platform/counters.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import type { ScanActor } from '../scan/guard.ts';
import { readOrgTimeZone } from '../scan/repo-org-clock.ts';
import { orgCodeCapClosed } from './status-events.ts';

/** Guess caps for the whole org, every kiosk together: adding kiosks adds no guesses. */
export const ORG_CODE_MISSES_PER_HOUR = 200;
export const ORG_CODE_MISSES_PER_DAY = 1000;
const HOUR_MS = 3_600_000;

export interface OrgCodeReservation {
  /** Over a cap: code entry is closed and the reservation is already given back. */
  refused: boolean;
  hourAt: number;
  dayAt: number;
}

const hourKey = (a: ScanActor) => `kiosk:code:h:${a.orgId}:${a.mode}`;
const dayKey = (a: ScanActor) => `kiosk:code:d:${a.orgId}:${a.mode}`;

/**
 * Takes a guest code miss on the org's hour and day (org time zone) budgets before the lookup, so parallel
 * guesses each count. A hit gives it back (`refundOrgCodeMiss`); a miss keeps it.
 */
export async function reserveOrgCodeMiss(
  ctx: ServiceContext,
  actor: ScanActor,
  knownZone?: string,
): Promise<OrgCodeReservation> {
  const now = ctx.clock.now();
  const zone = knownZone ?? (await readOrgTimeZone(ctx.env.DB, actor.orgId));
  const hourAt = now - (now % HOUR_MS);
  const dayAt = dayRange(localDate(now, zone), zone)[0];
  const hour = await bump(ctx.env.DB, hourKey(actor), hourAt);
  let day: number;
  try {
    day = await bump(ctx.env.DB, dayKey(actor), dayAt);
  } catch (error) {
    // The hour is already counted: give it back so a failed day write costs no guess.
    await bump(ctx.env.DB, hourKey(actor), hourAt, -1);
    throw error;
  }
  if (hour > ORG_CODE_MISSES_PER_HOUR || day > ORG_CODE_MISSES_PER_DAY) {
    await refundOrgCodeMiss(ctx, actor, { hourAt, dayAt });
    return { refused: true, hourAt, dayAt };
  }
  if (hour === ORG_CODE_MISSES_PER_HOUR || day === ORG_CODE_MISSES_PER_DAY) {
    await orgCodeCapClosed(
      ctx,
      actor.orgId,
      actor.mode,
      day === ORG_CODE_MISSES_PER_DAY ? dayAt : hourAt,
    );
    ctx.log.warn('kiosk.code.org_cap_reached', {
      orgId: actor.orgId,
      mode: actor.mode,
      code: day === ORG_CODE_MISSES_PER_DAY ? 'KIOSK_CODE_ORG_CAP_DAY' : 'KIOSK_CODE_ORG_CAP_HOUR',
    });
  }
  return { refused: false, hourAt, dayAt };
}

export async function refundOrgCodeMiss(
  ctx: ServiceContext,
  actor: ScanActor,
  at: { hourAt: number; dayAt: number },
): Promise<void> {
  await Promise.all([
    bump(ctx.env.DB, hourKey(actor), at.hourAt, -1),
    bump(ctx.env.DB, dayKey(actor), at.dayAt, -1),
  ]);
}
