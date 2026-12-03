import { dayRange, localDate } from '../../../shared/zoned.ts';
import { bump } from '../../platform/counters.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { readOrgTimeZone } from '../scan/repo-org-clock.ts';

/** Walk-ins one kiosk takes: per 10 minutes and per org-local day. Taken before any write. */
export const WALK_INS_PER_10_MIN = 20;
export const WALK_INS_PER_DAY = 200;
const BUCKET_MS = 600_000;

export interface WalkInReservation {
  bucketAt: number;
  dayAt: number;
}

const bucketKey = (scannerId: string) => `kiosk:walkin:m:${scannerId}`;
const dayKey = (scannerId: string) => `kiosk:walkin:d:${scannerId}`;

/** Reserves one walk-in for this device; null when over a cap (the reservation is already given back). */
export async function reserveWalkIn(
  ctx: ServiceContext,
  orgId: string,
  scannerId: string,
): Promise<WalkInReservation | null> {
  const now = ctx.clock.now();
  const zone = await readOrgTimeZone(ctx.env.DB, orgId);
  const at = {
    bucketAt: now - (now % BUCKET_MS),
    dayAt: dayRange(localDate(now, zone), zone)[0],
  };
  const bucket = await bump(ctx.env.DB, bucketKey(scannerId), at.bucketAt);
  const day = await bump(ctx.env.DB, dayKey(scannerId), at.dayAt);
  if (bucket > WALK_INS_PER_10_MIN || day > WALK_INS_PER_DAY) {
    await refundWalkIn(ctx, scannerId, at);
    ctx.log.warn('kiosk.walk_in.capped', {
      orgId,
      scannerId,
      code: day > WALK_INS_PER_DAY ? 'KIOSK_WALK_IN_CAP_DAY' : 'KIOSK_WALK_IN_CAP_BUCKET',
    });
    return null;
  }
  return at;
}

export async function refundWalkIn(
  ctx: ServiceContext,
  scannerId: string,
  at: WalkInReservation,
): Promise<void> {
  await bump(ctx.env.DB, bucketKey(scannerId), at.bucketAt, -1);
  await bump(ctx.env.DB, dayKey(scannerId), at.dayAt, -1);
}
