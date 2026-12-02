import { type AssuranceLevel, maxLevel } from '../../../shared/contracts/assurance.ts';
import type { ScanRole } from '../../../shared/contracts/scan.ts';
import { BADGE_LIMITS } from '../../../shared/contracts/scan-badges.ts';
import { type Check, rowIs } from '../../platform/authority-checks.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { fenceOfBadge } from './repo-badge-fence.ts';
import { badgePassVisibleCheck } from './repo-badge-reads.ts';
import type { ScannerRow } from './repo-device.ts';
import { type BindingEndReason, touchStaff, unbindStaff } from './repo-device-staff.ts';
import { clearStepUp, touchStepUp } from './repo-device-step.ts';
import type { ScanStaffRow } from './repo-staff.ts';

import { STAFF_IDLE_MS, STAFF_MAX_MS } from './staff-limits.ts';

export { STAFF_IDLE_MS, STAFF_MAX_MS };
export const STAFF_TOUCH_EVERY_MS = 60_000;
/** An extended binding stops this long after the sign-in at the latest. */
export const STAFF_HARD_MAX_MS = 14 * 3_600_000;
/** What one extend adds. */
export const STAFF_EXTEND_BY_MS = 3_600_000;

export interface BoundStaff {
  id: string;
  name: string;
  role: ScanRole;
  /** Monotonic staff revision, used to fence authorizations against changes. */
  updatedAt: number;
  /** The person has not taken the new PIN the server set: nothing but the reset goes through. */
  pinResetRequired: boolean;
  /** A badge sign-in's level, raised by a live step-up; null for a PIN sign-in (its level is the staff PIN's). */
  level: AssuranceLevel | null;
}

/** When a binding ends: its `staffUntil`, else 12 hours after sign-in. */
export const bindingEnd = (scanner: ScannerRow): number =>
  scanner.staffUntil ?? (scanner.staffSince ?? 0) + STAFF_MAX_MS;

/** True when a signed-in person's binding ran out: 15 minutes idle or its end. */
export const bindingExpired = (scanner: ScannerRow, now: number): boolean =>
  now - (scanner.staffSeenAt ?? 0) > STAFF_IDLE_MS || now > bindingEnd(scanner);

/** A step-up counts while its idle clock runs (user actions move it, polls do not) and the binding stands. */
export const stepUpLive = (scanner: ScannerRow, now: number): boolean =>
  scanner.staffStepLevel !== null &&
  scanner.staffStepSeenAt !== null &&
  now - scanner.staffStepSeenAt <= BADGE_LIMITS.stepUpIdleMs &&
  now <= bindingEnd(scanner);

/** The level of a badge binding now: its sign-in level, or the live step-up if higher. */
export function bindingLevel(scanner: ScannerRow, now: number): AssuranceLevel | null {
  if (scanner.staffVia !== 'badge' || !scanner.staffLevel) return null;
  return stepUpLive(scanner, now) && scanner.staffStepLevel
    ? maxLevel(scanner.staffLevel, scanner.staffStepLevel)
    : scanner.staffLevel;
}

/**
 * The badge half of the fences: the link is still active (by id, never `ended_at` as a time) and its
 * pass still counts. A link end, a void or a reissue ends the binding on the next request; a PIN change
 * and a disable do through the epoch. A badge binding that lost its link row reads as ended.
 */
async function badgeStands(ctx: ServiceContext, scanner: ScannerRow): Promise<boolean> {
  if (scanner.staffVia !== 'badge') return true;
  if (!scanner.staffBadgeId || !scanner.staffId) return false;
  const fence = await fenceOfBadge(ctx, scanner, scanner.staffBadgeId, 0);
  return (
    fence !== null &&
    fence.staffId === scanner.staffId &&
    fence.credentialGeneration === scanner.staffBadgeCredentialGeneration &&
    fence.lifecycleGeneration === scanner.staffBadgeLifecycleGeneration
  );
}

/**
 * The checks a write made on a badge binding adds to its grant (BL6): the link still active on its
 * pass, and the pass still at the generations the binding was made at. `passId` is the link's pass.
 */
export function badgeBindingChecks(scanner: ScannerRow, passId: string): Check[] {
  if (
    !scanner.staffBadgeId ||
    scanner.staffBadgeCredentialGeneration === null ||
    scanner.staffBadgeLifecycleGeneration === null
  )
    throw new Error('Not a badge binding.');
  return [
    rowIs('scan_staff_badges', scanner.staffBadgeId, { ended_at: null, pass_id: passId }, 'stale'),
    badgePassVisibleCheck(
      passId,
      scanner.staffBadgeCredentialGeneration,
      scanner.staffBadgeLifecycleGeneration,
    ),
  ];
}

/**
 * False while the binding stands, else why it ended: a reason for a change to the person, null for
 * the clock. The epoch compare is last-resort and fail closed: a binding made before the column
 * existed (0), or a staff row read without its epoch, ends.
 */
function endReason(
  scanner: ScannerRow,
  staff: ScanStaffRow | null,
  now: number,
): BindingEndReason | null | false {
  // An expired binding is not read with its staff (null), and ends by the clock whatever else changed.
  if (bindingExpired(scanner, now)) return null;
  if (!staff || staff.id !== scanner.staffId || staff.orgId !== scanner.orgId) return 'removed';
  if (staff.disabledAt !== null) return 'disabled';
  // A PIN set after this sign-in began (an admin reset, or the person's own) ends it everywhere else.
  if (staff.pinSetAt > (scanner.staffSince ?? 0)) return 'pin_changed';
  if (staff.authEpoch === undefined || staff.authEpoch !== scanner.staffAuthEpoch)
    return 'auth_epoch';
  return false;
}

/**
 * The staff member signed in on a scanner, or null. `staff` is the row read for `scanner.staffId`
 * (null when none was read because the binding expired). Ends the binding when it expired or the
 * person was disabled or removed. Activity is recorded at most once a minute.
 */
export async function boundStaff(
  ctx: ServiceContext,
  scanner: ScannerRow,
  staff: ScanStaffRow | null,
  /** False for a poll: reading is not activity, so it must not push the idle lock back. */
  touch = true,
  /** True only for a write a person made: a poll or a read never moves a step-up's idle clock. */
  stepTouch = touch,
): Promise<BoundStaff | null> {
  if (!scanner.staffId) return null;
  const now = ctx.clock.now();
  const ended = endReason(scanner, staff, now);
  if (ended !== false || !staff) {
    await unbindStaff(ctx, scanner, ended || undefined);
    return null;
  }
  if (!(await badgeStands(ctx, scanner))) {
    await unbindStaff(ctx, scanner, 'badge_ended');
    return null;
  }
  if (scanner.staffStepLevel !== null) {
    if (!stepUpLive(scanner, now)) clearStepUp(scanner);
    else if (stepTouch) await touchStepUp(ctx.env.DB, scanner, now, STAFF_TOUCH_EVERY_MS);
  }
  if (touch && (scanner.staffSeenAt ?? 0) <= now - STAFF_TOUCH_EVERY_MS)
    await touchStaff(ctx.env.DB, scanner, now, STAFF_TOUCH_EVERY_MS);
  return {
    id: staff.id,
    name: staff.name,
    role: staff.role,
    updatedAt: staff.updatedAt,
    pinResetRequired: staff.pinResetRequired,
    level: bindingLevel(scanner, now),
  };
}

/** A step-up's idle clock moves only for a write a person made: reads, polls, uploads and reports never do. */
const personActs = (method: string, path: string, keepIdle?: boolean): boolean =>
  !keepIdle &&
  method !== 'GET' &&
  method !== 'HEAD' &&
  !/\/(?:batch|devices?|push|help|diagnostics)(?:\/|$)/.test(path);

export const boundForRequest = (
  ctx: ServiceContext,
  scanner: ScannerRow,
  staff: ScanStaffRow | null,
  req: { method: string; path: string },
  options: { keepIdle?: boolean },
) =>
  boundStaff(
    ctx,
    scanner,
    staff,
    !options.keepIdle,
    personActs(req.method, req.path, options.keepIdle),
  );
