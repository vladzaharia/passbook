import { KIOSK_COPY } from '../../../shared/copy/scan-kiosk.ts';
import { isKioskRole } from '../../../shared/scan-roles.ts';
import { claim } from '../../platform/counters.ts';
import { AppError } from '../../platform/errors.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import type { ScanActor } from './actor.ts';
import type { ScannerRow } from './repo-device.ts';
import { orgTimeZoneOf, orgTimeZoneStmt } from './repo-org-clock.ts';
import { pinOnlyOff, refundSlot, reserveSlot, windowStarts } from './repo-pin-only.ts';
import { KIOSK_PIN_DAILY_CAP, KIOSK_PIN_HOURLY_CAP } from './staff-pin-only.ts';

/** Junk badge reads per kiosk: fixed, not scaled by staff count (a badge code is high entropy). */
export const KIOSK_BADGE_READ_HOURLY_CAP = 10;
export const KIOSK_BADGE_READ_DAILY_CAP = 30;

const countOf = (result: D1Result | undefined) =>
  (result?.results?.[0] as { count?: number } | undefined)?.count;

/**
 * A kiosk counter of its own (hour and org-local day, fixed caps), reserved before the step runs. It
 * touches no PIN-only budget, writes no `scanner.pin_only_daily_limit` audit row (the only thing the
 * `PIN_ONLY_LOCKOUT_DAYS` org lockout counts) and no org-wide key. Returns the refund.
 */
async function reserveOwnBudget(
  ctx: ServiceContext,
  scanner: ScannerRow,
  own: { name: 'badgeread' | 'badgepin'; hour: number; day: number; log: string; code: string },
): Promise<() => Promise<void>> {
  const db = ctx.env.DB;
  const { orgId } = scanner;
  const [zone] = await db.batch([orgTimeZoneStmt(db, orgId)]);
  const starts = windowStarts(ctx.clock.now(), orgTimeZoneOf(zone));
  const slots = [
    { key: `scan:${own.name}:h:${scanner.id}`, window: starts.hour, cap: own.hour },
    { key: `scan:${own.name}:d:${scanner.id}`, window: starts.day, cap: own.day },
  ];
  const results = await db.batch(slots.map((c) => reserveSlot(db, c)));
  const taken = slots.filter((_, i) => countOf(results[i]) !== undefined);
  if (taken.length < slots.length) {
    for (const c of taken) await db.batch([refundSlot(db, c)]);
    if (await claim(db, `scan:${own.name}locked:${scanner.id}`, starts.hour))
      ctx.log.warn(own.log, { orgId, scannerId: scanner.id, code: own.code });
    throw new AppError('KIOSK_PIN_LOCKED', 429, KIOSK_COPY.staff.pinLocked);
  }
  return async () => {
    await db.batch([...slots].reverse().map((c) => refundSlot(db, c)));
  };
}

/** Junk badge reads per kiosk, apart from every PIN budget. Refunded for a read that signed in or asked for the PIN. */
export const reserveKioskBadgeReadBudget = (ctx: ServiceContext, scanner: ScannerRow) =>
  reserveOwnBudget(ctx, scanner, {
    name: 'badgeread',
    hour: KIOSK_BADGE_READ_HOURLY_CAP,
    day: KIOSK_BADGE_READ_DAILY_CAP,
    log: 'scan.kiosk_badge_locked',
    code: 'KIOSK_BADGE_LOCKED',
  });

/**
 * Wrong badge PINs per kiosk: fixed caps, not scaled by staff count and with no org-wide counter, so a
 * guest with one photographed badge cannot lock other kiosks (the D16 per-person caps bound guesses on
 * one badge). Refunded only once the bind succeeds.
 */
export const reserveKioskPinStepBudget = (ctx: ServiceContext, scanner: ScannerRow) =>
  reserveOwnBudget(ctx, scanner, {
    name: 'badgepin',
    hour: KIOSK_PIN_HOURLY_CAP,
    day: KIOSK_PIN_DAILY_CAP,
    log: 'scan.kiosk_badge_pin_locked',
    code: 'KIOSK_BADGE_PIN_LOCKED',
  });

/** A kiosk is public: whatever the org's level says, a badge there needs at least Medium. */
export const kioskFloor = (scanner: { deviceRole?: unknown }) =>
  isKioskRole(scanner.deviceRole) ? ('medium' as const) : undefined;

export const refundKioskBudget = (
  ctx: ServiceContext,
  actor: ScanActor,
  scanner: ScannerRow,
  refund: () => Promise<void>,
) =>
  refund().catch((error: unknown) =>
    ctx.log.error('scan.kiosk_badge_refund_failed', {
      orgId: actor.orgId,
      scannerId: scanner.id,
      code: 'KIOSK_BADGE_REFUND',
      error,
    }),
  );

/** PIN-only sign-in switched off (by an admin or a lockout) means no staff on this kiosk, badges included. */
export async function requireKioskStaffOn(ctx: ServiceContext, scanner: ScannerRow): Promise<void> {
  if (isKioskRole(scanner.deviceRole) && (await pinOnlyOff(ctx.env.DB, scanner.orgId)))
    throw new AppError('KIOSK_STAFF_SIGN_IN_OFF', 409, KIOSK_COPY.staff.signInOff);
}
