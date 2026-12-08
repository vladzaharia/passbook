import type { z } from 'zod';
import {
  AssuranceFactorSchema,
  type AssuranceLevel,
  maxLevel,
  type StaffAssuranceSchema,
} from '../../../shared/contracts/assurance.ts';
import type { ScanRole } from '../../../shared/contracts/scan.ts';
import { BADGE_LIMITS } from '../../../shared/contracts/scan-badges.ts';
import { SHARED_REACH_CONFIRM_MS } from '../../../shared/contracts/scan-help-events.ts';
import { isKioskRole } from '../../../shared/scan-roles.ts';
import { type Check, rowIs } from '../../platform/authority-checks.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { fenceOfBadge } from './repo-badge-fence.ts';
import { badgePassVisibleCheck } from './repo-badge-reads.ts';
import type { ScannerRow } from './repo-device.ts';
import { type BindingEndReason, touchStaff, unbindStaff } from './repo-device-staff.ts';
import { clearStepUp } from './repo-device-step.ts';
import type { ScanStaffRow } from './repo-staff.ts';

import {
  STAFF_IDLE_MS,
  STAFF_MAX_MS,
  STAFF_TOUCH_EVERY_MS,
  staffLimitsOf,
} from './staff-limits.ts';

export { markGuestRoute, nextStamping } from './step-gestures.ts';
export { STAFF_IDLE_MS, STAFF_MAX_MS, STAFF_TOUCH_EVERY_MS };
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
  /** The person may use identify mode on a device that does not allow it for everyone. */
  identify: boolean;
  /** The camera this person starts with; null follows the device. */
  cameraDefault?: 'on' | 'off' | null;
  /** A badge sign-in's level, raised by a live step-up; null for a PIN sign-in (its level is the staff PIN's). */
  level: AssuranceLevel | null;
}

/** The camera this person starts with: their own setting, else off for a manager, else the device's. */
export const cameraDefaultOf = (
  staff: Pick<BoundStaff, 'role' | 'cameraDefault'>,
): { cameraDefault: 'on' | 'off' } | Record<string, never> => {
  const v = staff.cameraDefault ?? (staff.role === 'manager' ? 'off' : null);
  return v ? { cameraDefault: v } : {};
};

/** When a binding ends: its `staffUntil`, else 12 hours after sign-in. */
export const bindingEnd = (scanner: ScannerRow): number => {
  const cap = (scanner.staffSince ?? 0) + staffLimitsOf(scanner.deviceRole).maxMs;
  // A kiosk's binding never outlasts its cap, extended or not.
  return isKioskRole(scanner.deviceRole) ? cap : (scanner.staffUntil ?? cap);
};

/** True when a signed-in person's binding ran out: 15 minutes idle or its end. */
export const bindingExpired = (scanner: ScannerRow, now: number): boolean =>
  now - (scanner.staffSeenAt ?? 0) > staffLimitsOf(scanner.deviceRole).idleMs ||
  now > bindingEnd(scanner);

/**
 * A step-up counts while its idle clock runs (user actions move it, polls do not) and the binding stands.
 * The idle is the shorter of the step-up's own and the device role's, so a kiosk's step-up never outlives its session.
 */
export const stepUpLive = (scanner: ScannerRow, now: number): boolean =>
  scanner.staffStepLevel !== null &&
  scanner.staffStepSeenAt !== null &&
  now - scanner.staffStepSeenAt <=
    Math.min(BADGE_LIMITS.stepUpIdleMs, staffLimitsOf(scanner.deviceRole).idleMs) &&
  now <= bindingEnd(scanner);

/** When a live step-up lapses unless a gesture touches it, or null when none is live. */
export const stepUpEnd = (scanner: ScannerRow, now: number): number | null =>
  stepUpLive(scanner, now) && scanner.staffStepSeenAt !== null
    ? Math.min(
        scanner.staffStepSeenAt +
          Math.min(BADGE_LIMITS.stepUpIdleMs, staffLimitsOf(scanner.deviceRole).idleMs),
        bindingEnd(scanner),
      )
    : null;

const FACTORS = AssuranceFactorSchema.options;
const viaOf = (scanner: ScannerRow): z.infer<typeof StaffAssuranceSchema>['via'] => {
  const factor = FACTORS.find((f) => f === scanner.staffFactor);
  return {
    factor: factor ?? 'static',
    pin:
      scanner.staffPinKind === 'personal' || scanner.staffPinKind === 'staff'
        ? scanner.staffPinKind
        : null,
  };
};

/**
 * The session's `staff.assurance` for a badge binding: its level, and the step-up with its deadline while
 * one holds. `via` is what the binding was made with (`0540`). A binding that predates those columns has
 * no stored factor and the contract requires `via`, so it reads as the weakest factor, `static`.
 */
export function assuranceOf(
  scanner: ScannerRow | null,
  level: AssuranceLevel | null,
  now: number,
): { assurance?: z.infer<typeof StaffAssuranceSchema> } {
  if (!scanner || !level) return {};
  const until = stepUpEnd(scanner, now);
  return {
    assurance: {
      level,
      via: viaOf(scanner),
      ...(until !== null && scanner.staffStepLevel
        ? { stepLevel: scanner.staffStepLevel, stepUntil: until }
        : {}),
    },
  };
}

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
  // A link sign-in lives only while the staff row is linked to someone.
  if (scanner.staffVia === 'link' && staff.userId === null) return 'unlinked';
  // A PIN set after this sign-in began (an admin reset, or the person's own) ends it everywhere else.
  if (staff.pinSetAt > (scanner.staffSince ?? 0)) return 'pin_changed';
  if (staff.authEpoch === undefined || staff.authEpoch !== scanner.staffAuthEpoch)
    return 'auth_epoch';
  return false;
}

/** A Manager who signed in by PIN alone acts as door staff until their PIN was confirmed in the last 2 minutes. */
const doorCapped = (scanner: ScannerRow, staff: ScanStaffRow, now: number): boolean =>
  scanner.staffPinKind === 'door' &&
  staff.role === 'manager' &&
  (scanner.staffConfirmedAt === null || now - scanner.staffConfirmedAt > SHARED_REACH_CONFIRM_MS);

/**
 * The staff member signed in on a scanner, or null. `staff` is the row read for `scanner.staffId`
 * (null when none was read because the binding expired). Ends the binding when it expired or the
 * person was disabled or removed. Activity is recorded at most once a minute, after the response.
 */
export async function boundStaff(
  ctx: ServiceContext,
  scanner: ScannerRow,
  staff: ScanStaffRow | null,
  /** False for a poll: reading is not activity, so it must not push the idle lock back. */
  touch = true,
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
  }
  // Off the request path: the write is guarded by its WHERE, and the grant re-checks idle in SQL.
  const { idleMs, touchMs } = staffLimitsOf(scanner.deviceRole);
  if (touch && (scanner.staffSeenAt ?? 0) <= now - touchMs) {
    const touching = touchStaff(ctx.env.DB, scanner, now, touchMs);
    // Near the idle limit the grant must see the renewed `staff_seen_at`, so wait for the write.
    if ((scanner.staffSeenAt ?? 0) < now - (idleMs - touchMs)) await touching;
    else ctx.waitUntil(touching);
  }
  return {
    id: staff.id,
    name: staff.name,
    role: doorCapped(scanner, staff, now) ? 'door' : staff.role,
    updatedAt: staff.updatedAt,
    pinResetRequired: staff.pinResetRequired,
    identify: staff.identify,
    cameraDefault: staff.cameraDefault,
    level: bindingLevel(scanner, now),
  };
}
