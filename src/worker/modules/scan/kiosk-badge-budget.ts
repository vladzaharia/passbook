import { KIOSK_COPY } from '../../../shared/copy/scan-kiosk.ts';
import { isKioskRole } from '../../../shared/scan-roles.ts';
import { claim } from '../../platform/counters.ts';
import { AppError } from '../../platform/errors.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import type { ScanActor } from './actor.ts';
import type { ScannerRow } from './repo-device.ts';
import { orgTimeZoneOf, orgTimeZoneStmt } from './repo-org-clock.ts';
import {
  budgetStatements,
  pinOnlyStaffCountStatement,
  refundSlot,
  reserveSlot,
  windowStarts,
} from './repo-pin-only.ts';
import {
  KIOSK_PIN_HOURLY_CAP,
  kioskDailyCap,
  kioskLockedKey,
  pinOnlyDailyCap,
} from './staff-pin-only.ts';

/** Junk badge reads per kiosk: fixed, not scaled by staff count (a badge code is high entropy). */
export const KIOSK_BADGE_READ_HOURLY_CAP = 10;
export const KIOSK_BADGE_READ_DAILY_CAP = 30;

const countOf = (result: D1Result | undefined) =>
  (result?.results?.[0] as { count?: number } | undefined)?.count;

/**
 * A kiosk's badge read spends its own per-kiosk miss counter (hour and org-local day), reserved before
 * the read is resolved. It never touches the PIN budgets, so junk reads cannot lock PIN sign-in, here
 * or on another kiosk. Returns the refund for a read that signed someone in (or asked for their PIN);
 * every other outcome stays counted.
 */
export async function reserveKioskBadgeReadBudget(
  ctx: ServiceContext,
  scanner: ScannerRow,
): Promise<() => Promise<void>> {
  const db = ctx.env.DB;
  const { orgId } = scanner;
  const [zone] = await db.batch([orgTimeZoneStmt(db, orgId)]);
  const starts = windowStarts(ctx.clock.now(), orgTimeZoneOf(zone));
  const slots = [
    {
      key: `scan:badgeread:h:${scanner.id}`,
      window: starts.hour,
      cap: KIOSK_BADGE_READ_HOURLY_CAP,
    },
    { key: `scan:badgeread:d:${scanner.id}`, window: starts.day, cap: KIOSK_BADGE_READ_DAILY_CAP },
  ];
  const results = await db.batch(slots.map((c) => reserveSlot(db, c)));
  const taken = slots.filter((_, i) => countOf(results[i]) !== undefined);
  if (taken.length < slots.length) {
    for (const c of taken) await db.batch([refundSlot(db, c)]);
    if (await claim(db, `scan:badgereadlocked:${scanner.id}`, starts.hour))
      ctx.log.warn('scan.kiosk_badge_locked', {
        orgId,
        scannerId: scanner.id,
        code: 'KIOSK_BADGE_LOCKED',
      });
    throw new AppError('KIOSK_PIN_LOCKED', 429, KIOSK_COPY.staff.pinLocked);
  }
  return async () => {
    await db.batch([...slots].reverse().map((c) => refundSlot(db, c)));
  };
}

/**
 * A kiosk's badge PIN step spends the same wrong-attempt budget as its PIN-only sign-in (the device's
 * hour and day and the org-wide kiosk day), reserved before the PIN is verified, so a held badge cannot
 * be used to guess faster than a typed PIN. Returns the refund, taken only once the bind succeeds.
 */
export async function reserveKioskPinStepBudget(
  ctx: ServiceContext,
  scanner: ScannerRow,
): Promise<() => Promise<void>> {
  const db = ctx.env.DB;
  const { orgId } = scanner;
  const [total, zone] = await db.batch([
    pinOnlyStaffCountStatement(db, orgId),
    orgTimeZoneStmt(db, orgId),
  ]);
  const staff = countOf(total) ?? 0;
  const budget = budgetStatements(
    ctx,
    `kiosk:${scanner.id}`,
    { hour: KIOSK_PIN_HOURLY_CAP, day: kioskDailyCap(staff) },
    { zone: orgTimeZoneOf(zone), orgId, orgDayCap: pinOnlyDailyCap(staff) },
  );
  const [hour, day, org] = await db.batch(budget.reserve);
  const counts = { hour: countOf(hour), day: countOf(day), org: countOf(org) };
  if (counts.hour === undefined || counts.day === undefined || counts.org === undefined) {
    // One counter took a slot another refused: give it back.
    for (const which of ['hour', 'day', 'org'] as const)
      if (counts[which] !== undefined) await db.batch(budget.release(which));
    if (await claim(db, kioskLockedKey(scanner.id), budget.hour.window))
      ctx.log.warn('scan.kiosk_pin_locked', {
        orgId,
        scannerId: scanner.id,
        code: 'KIOSK_PIN_LOCKED',
      });
    throw new AppError('KIOSK_PIN_LOCKED', 429, KIOSK_COPY.staff.pinLocked);
  }
  return async () => {
    await db.batch(budget.refund());
  };
}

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
