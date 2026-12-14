import { KIOSK_COPY } from '../../../shared/copy/scan-kiosk.ts';
import { isKioskRole } from '../../../shared/scan-roles.ts';
import { claim } from '../../platform/counters.ts';
import { AppError } from '../../platform/errors.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { auditStmt } from '../audit/repo.ts';
import { grantedAudit } from '../audit/repo-granted.ts';
import { captureCredentialKeyEnv } from '../passes/credential-keyset.ts';
import { mailPinOnlyOff } from './pin-only-notice.ts';
import type { ScannerRow } from './repo-device.ts';
import { orgTimeZoneOf, orgTimeZoneStmt } from './repo-org-clock.ts';
import {
  budgetStatements,
  pinOnlyGateStatements,
  pinOnlyIsOff,
  pinOnlyLockoutStatement,
  spentDays,
} from './repo-pin-only.ts';
import { flagPinReset, pinStateGrant } from './repo-pin-tag.ts';
import { pinOnlyCandidatesStatement } from './repo-staff.ts';
import {
  ANY_STAFF,
  pinStaffListFromResult,
  preparePinReservation,
  type VerifiedPinSnapshot,
} from './staff-pin.ts';
import { pinOnlyDecision } from './staff-pin-decide.ts';
import { pinMatcher, pinTag } from './staff-pin-hash.ts';
import { staffScope } from './staff-usable.ts';

/** Past this many active staff a PIN alone is not accepted: a name is asked for. */
export const PIN_ONLY_MAX_STAFF = 100;
const clamp = (value: number, low: number, high: number) => Math.max(low, Math.min(high, value));
/**
 * A guess can hit any of the N active staff, so each wrong PIN costs the org about N guesses. The
 * budgets keep N times the misses near a constant: org-wide wrong PINs an hour, and a day. At the
 * most staff allowed that is 1 an hour and 4 a day; the worst sustained chance a PIN falls is about
 * 0.3% a week and 1.2% a month, in line with name + PIN on one device.
 */
export const pinOnlyHourlyCap = (staff: number) =>
  clamp(Math.floor(150 / Math.max(1, staff)), 1, 15);
export const pinOnlyDailyCap = (staff: number) =>
  clamp(Math.floor(400 / Math.max(1, staff)), 4, 40);
/** Daily budgets spent on this many days of 7 turn PIN-only off for the org until an admin turns it on. */
export const PIN_ONLY_LOCKOUT_DAYS = 3;
/** A kiosk's own wrong-PIN budget: guests typing PINs spend this device's, never the org's. */
export const KIOSK_PIN_HOURLY_CAP = 6;
export const KIOSK_PIN_DAILY_CAP = 20;
/** A kiosk's day budget is half the org's (it falls as staff grow), so one kiosk cannot spend the org-wide kiosk counter. */
export const kioskDailyCap = (staff: number) =>
  Math.min(KIOSK_PIN_DAILY_CAP, Math.max(2, Math.floor(pinOnlyDailyCap(staff) / 2)));

/** The once-per-window markers of a kiosk's lock audit and log (`scope` is the scanner, or the org for the org-wide one). */
export const kioskAuditKey = (action: string, scope: string) =>
  `scan:kioskaudit:${action}:${scope}`;
export const kioskLockedKey = (scannerId: string) => `scan:kiosklocked:${scannerId}`;

const nameRequired = () =>
  new AppError('STAFF_NAME_REQUIRED', 409, 'Pick your name, then enter your PIN.');

const kioskSignInOff = () =>
  new AppError('KIOSK_STAFF_SIGN_IN_OFF', 409, KIOSK_COPY.staff.signInOff);

const kioskLocked = () => new AppError('KIOSK_PIN_LOCKED', 429, KIOSK_COPY.staff.pinLocked);

const countOf = (result: D1Result | undefined) =>
  (result?.results?.[0] as { count?: number } | undefined)?.count;

/** Audit rows, logs and the lockout for a wrong PIN, written once the miss is known. */
async function recordMiss(
  ctx: ServiceContext,
  scanner: ScannerRow,
  counts: { hour: number | undefined; day: number | undefined; org?: number },
  caps: { hour: number; day: number; org?: number },
  windows: { hour: number; day: number; org?: number },
  matched: readonly { id: string; role: string }[],
  perDevice: boolean,
) {
  const db = ctx.env.DB;
  const { orgId } = scanner;
  const scannerId = scanner.id;
  const entry = (action: string, targetType: string, targetId: string) =>
    auditStmt(db, ctx, {
      orgId,
      actorType: 'scanner',
      actorId: scannerId,
      action,
      targetType,
      targetId,
    });
  const audits: D1PreparedStatement[] = [];
  // A shared PIN and a Manager's PIN answer as a wrong one; the audit is how an admin finds them.
  // With a shared PIN the pin_shared rows commit in the grant that flags the reset, below.
  if (matched[0]?.role === 'manager' && matched.length === 1)
    audits.push(entry('scan_staff.pin_only_manager', 'scan_staff', matched[0].id));
  // A kiosk's budget is its own: spending it must not pause PIN-only or count toward the org lockout.
  if (perDevice) {
    // Once per window: only the miss that spends the last slot writes it.
    const spent = (
      [
        ['hour', 'scanner.kiosk_pin_paused', 'KIOSK_PIN_PAUSED'],
        ['day', 'scanner.kiosk_pin_daily_limit', 'KIOSK_PIN_DAILY_LIMIT'],
        ['org', 'scanner.kiosk_pin_org_limit', 'KIOSK_PIN_ORG_LIMIT'],
      ] as const
    ).filter(([k]) => counts[k] !== undefined && counts[k] === caps[k]);
    for (const [which, action, code] of spent) {
      // A refunded sign-in can bring the count back to cap-1, so the same window must not audit twice.
      const key = kioskAuditKey(action, which === 'org' ? orgId : scannerId);
      if (!(await claim(db, key, windows[which] ?? windows.day))) continue;
      audits.push(entry(action, 'scanner', scannerId));
      ctx.log.warn(`scan.${action.slice('scanner.'.length)}`, { orgId, scannerId, code });
    }
  }
  const hourSpent = !perDevice && counts.hour === caps.hour;
  const daySpent = !perDevice && counts.day === caps.day;
  if (hourSpent) {
    audits.push(entry('scanner.pin_only_paused', 'scanner', scannerId));
    ctx.log.warn('scan.pin_only_paused', { orgId, scannerId, code: 'PIN_ONLY_PAUSED' });
  }
  if (daySpent) {
    audits.push(entry('scanner.pin_only_daily_limit', 'scanner', scannerId));
    ctx.log.error('scan.pin_only_daily_limit', { orgId, scannerId, code: 'PIN_ONLY_DAILY_LIMIT' });
  }
  const shared = matched.length > 1;
  if (!audits.length && !shared) return;
  if (shared) {
    // Both are flagged: at their next sign-in by name the server sets each a new PIN (a Manager needs an admin).
    const g = pinStateGrant(ctx, scanner);
    for (const person of matched) {
      flagPinReset(g, person.id);
      g.add(
        grantedAudit(g, ctx, {
          orgId,
          actorType: 'scanner',
          actorId: scannerId,
          action: 'scan_staff.pin_shared',
          targetType: 'scan_staff',
          targetId: person.id,
        }),
      );
    }
    await g.commit();
  }
  if (audits.length) await db.batch(audits);
  if (!daySpent) return;
  const now = ctx.clock.now();
  const spent = await spentDays(db, orgId, now);
  if ((spent?.days ?? 0) < PIN_ONLY_LOCKOUT_DAYS) return;
  await db.batch([
    pinOnlyLockoutStatement(db, orgId, now),
    entry('scan.pin_only_off', 'org', orgId),
  ]);
  ctx.log.error('scan.pin_only_off', { orgId, scannerId, code: 'PIN_ONLY_OFF' });
  await mailPinOnlyOff(ctx, orgId);
}

/**
 * The one active Door or Desk member who has this PIN. The device's counters are the reservation's
 * (a miss costs the device as it does with a name); the org budget is reserved first and kept for
 * every miss. A shared PIN, a Manager's PIN and an unknown PIN are all the same wrong PIN.
 */
export async function checkPinOnly(
  ctx: ServiceContext,
  scanner: ScannerRow,
  pin: string,
  /** Only this person's PIN passes: anyone else's is a miss, so the call cannot probe other people's PINs. */
  mustBe?: string,
): Promise<VerifiedPinSnapshot> {
  const db = ctx.env.DB;
  const { orgId } = scanner;
  const scannerId = scanner.id;
  const [lock, setting, total, zone] = await db.batch([
    ...pinOnlyGateStatements(db, orgId, staffScope(scanner.mode, scanner.id)),
    orgTimeZoneStmt(db, orgId),
  ]);
  const staff = countOf(total) ?? 0;
  const perDevice = isKioskRole(scanner.deviceRole);
  if ((lock && setting && pinOnlyIsOff(lock, setting)) || staff > PIN_ONLY_MAX_STAFF)
    throw perDevice ? kioskSignInOff() : nameRequired();
  const budget = budgetStatements(
    ctx,
    perDevice ? `kiosk:${scannerId}` : orgId,
    {
      hour: perDevice ? KIOSK_PIN_HOURLY_CAP : pinOnlyHourlyCap(staff),
      day: perDevice ? kioskDailyCap(staff) : pinOnlyDailyCap(staff),
    },
    perDevice ? { zone: orgTimeZoneOf(zone), orgId, orgDayCap: pinOnlyDailyCap(staff) } : undefined,
  );
  const [hourResult, dayResult, orgResult] = await db.batch(budget.reserve);
  const counts = { day: countOf(dayResult), hour: countOf(hourResult), org: countOf(orgResult) };
  if (
    counts.day === undefined ||
    counts.hour === undefined ||
    (budget.orgDay && counts.org === undefined)
  ) {
    // One counter took a slot another refused: give it back.
    for (const which of ['hour', 'day', 'org'] as const)
      if (counts[which] !== undefined) await db.batch(budget.release(which));
    if (perDevice) {
      // Once per window, like the audit entry: a day lock claims the day, so it is not logged again every hour.
      const dayLocked = counts.day === undefined;
      const claimKey = dayLocked ? `${kioskLockedKey(scannerId)}:d` : kioskLockedKey(scannerId);
      if (await claim(db, claimKey, dayLocked ? budget.day.window : budget.hour.window))
        ctx.log.warn('scan.kiosk_pin_locked', { orgId, scannerId, code: 'KIOSK_PIN_LOCKED' });
      throw kioskLocked();
    }
    ctx.log.warn('scan.pin_only_paused', { orgId, scannerId, code: 'PIN_ONLY_PAUSED' });
    throw nameRequired();
  }
  const refundBudget = () => db.batch(budget.refund());
  const reservation = preparePinReservation(ctx, { scannerId, orgId, staffId: ANY_STAFF });
  try {
    const tag = await pinTag(ctx.env, orgId, pin);
    const results = await db.batch([
      pinOnlyCandidatesStatement(db, orgId, tag, staffScope(scanner.mode, scanner.id)),
      ...reservation.stmts,
    ]);
    const keyEnv = captureCredentialKeyEnv(ctx.env);
    const only = pinOnlyDecision(
      { pinEnv: keyEnv, orgId, staffId: ANY_STAFF },
      pinStaffListFromResult(results[0]),
      pin,
      await pinMatcher(keyEnv),
      !(results[0]?.results as { tag_hit?: number }[] | undefined)?.some((r) => r.tag_hit === 1),
      !perDevice,
    );
    try {
      const verified = await reservation.verifyOnly(results.slice(1), only);
      if (!verified) throw new Error('PIN matched no staff snapshot');
      if (mustBe !== undefined && verified.id !== mustBe)
        throw new AppError('PIN_INVALID', 400, 'Wrong PIN. Try again later.');
      await refundBudget();
      return verified;
    } catch (error) {
      if (error instanceof AppError && error.code === 'PIN_INVALID')
        // Deferred on every miss, so an audit for a shared or Manager PIN cannot make that answer slower.
        ctx.waitUntil(
          recordMiss(
            ctx,
            scanner,
            counts as { hour: number; day: number; org?: number },
            { hour: budget.hour.cap, day: budget.day.cap, org: budget.orgDay?.cap },
            { hour: budget.hour.window, day: budget.day.window, org: budget.orgDay?.window },
            only.matched(),
            perDevice,
          ).catch((cause: unknown) =>
            ctx.log.error('scan.pin_only_audit_failed', {
              orgId,
              code: 'PIN_ONLY_AUDIT',
              error: cause,
            }),
          ),
        );
      // A device lockout is not a guess, so the org does not pay for it.
      else if (error instanceof AppError && error.code === 'RATE_LIMITED') await refundBudget();
      throw error;
    }
  } finally {
    // A failed refund must not fail a verified sign-in; the attempt stays counted.
    await reservation
      .refund()
      .catch((error: unknown) =>
        ctx.log.error('scan.pin_refund_failed', { code: 'PIN_REFUND', error }),
      );
  }
}
