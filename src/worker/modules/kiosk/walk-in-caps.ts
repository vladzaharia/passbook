import { dayRange, localDate } from '../../../shared/zoned.ts';
import { bump } from '../../platform/counters.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { readOrgTimeZone } from '../scan/repo-org-clock.ts';

/**
 * Walk-ins one kiosk takes: per 10 minutes and per org-local day, plus an org-wide ceiling per day.
 * The attempt counter is never given back, so a refused walk-in still costs the kiosk an attempt.
 */
export const WALK_INS_PER_10_MIN = 20;
export const WALK_INS_PER_DAY = 200;
export const WALK_IN_ATTEMPTS_PER_10_MIN = 60;
export const WALK_INS_PER_ORG_DAY = 2000;
const BUCKET_MS = 600_000;

export interface WalkInReservation {
  bucketAt: number;
  dayAt: number;
}

const bucketKey = (scannerId: string) => `kiosk:walkin:m:${scannerId}`;
const dayKey = (scannerId: string) => `kiosk:walkin:d:${scannerId}`;
const attemptKey = (scannerId: string) => `kiosk:walkin:a:${scannerId}`;
const orgKey = (orgId: string) => `kiosk:walkin:o:${orgId}`;

/** Reserves one walk-in for this device; null when over a cap (the reservation is already given back). */
export async function reserveWalkIn(
  ctx: ServiceContext,
  orgId: string,
  scannerId: string,
): Promise<WalkInReservation | null> {
  const now = ctx.clock.now();
  const bucketAt = now - (now % BUCKET_MS);
  const attempts = await bump(ctx.env.DB, attemptKey(scannerId), bucketAt);
  if (attempts > WALK_IN_ATTEMPTS_PER_10_MIN) {
    ctx.log.warn('kiosk.walk_in.capped', { orgId, scannerId, code: 'KIOSK_WALK_IN_CAP_ATTEMPTS' });
    return null;
  }
  const zone = await readOrgTimeZone(ctx.env.DB, orgId);
  const at = { bucketAt, dayAt: dayRange(localDate(now, zone), zone)[0] };
  const bucket = await bump(ctx.env.DB, bucketKey(scannerId), at.bucketAt);
  const day = await bump(ctx.env.DB, dayKey(scannerId), at.dayAt);
  const org = await bump(ctx.env.DB, orgKey(orgId), at.dayAt);
  if (bucket > WALK_INS_PER_10_MIN || day > WALK_INS_PER_DAY || org > WALK_INS_PER_ORG_DAY) {
    await refundWalkIn(ctx, orgId, scannerId, at);
    ctx.log.warn('kiosk.walk_in.capped', {
      orgId,
      scannerId,
      code:
        org > WALK_INS_PER_ORG_DAY
          ? 'KIOSK_WALK_IN_CAP_ORG_DAY'
          : day > WALK_INS_PER_DAY
            ? 'KIOSK_WALK_IN_CAP_DAY'
            : 'KIOSK_WALK_IN_CAP_BUCKET',
    });
    return null;
  }
  return at;
}

/** Gives the slot back; only before a pass exists. The attempt stays counted. */
export async function refundWalkIn(
  ctx: ServiceContext,
  orgId: string,
  scannerId: string,
  at: WalkInReservation,
): Promise<void> {
  await bump(ctx.env.DB, bucketKey(scannerId), at.bucketAt, -1);
  await bump(ctx.env.DB, dayKey(scannerId), at.dayAt, -1);
  await bump(ctx.env.DB, orgKey(orgId), at.dayAt, -1);
}
