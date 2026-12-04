import { KIOSK_COPY } from '../../../shared/copy/scan-kiosk.ts';
import { claim } from '../../platform/counters.ts';
import { AppError } from '../../platform/errors.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import type { ScannerRow } from './repo-device.ts';
import { orgTimeZoneOf, orgTimeZoneStmt } from './repo-org-clock.ts';
import { budgetStatements, pinOnlyStaffCountStatement } from './repo-pin-only.ts';
import {
  KIOSK_PIN_HOURLY_CAP,
  kioskDailyCap,
  kioskLockedKey,
  pinOnlyDailyCap,
} from './staff-pin-only.ts';

const countOf = (result: D1Result | undefined) =>
  (result?.results?.[0] as { count?: number } | undefined)?.count;

/**
 * A kiosk's badge read spends the same wrong-attempt budget as its PIN (the device's hour and day and
 * the org-wide kiosk day), reserved before the read is resolved. A public screen therefore cannot be
 * used to probe badges faster than it can be used to probe PINs. Returns the refund for a read that
 * signed someone in (or asked for their PIN); every other outcome stays counted.
 */
export async function reserveKioskBadgeBudget(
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
