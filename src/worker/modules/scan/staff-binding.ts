import type { ScanRole } from '../../../shared/contracts/scan.ts';
import { isKioskRole } from '../../../shared/scan-roles.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import type { ScannerRow } from './repo-device.ts';
import { type BindingEndReason, touchStaff, unbindStaff } from './repo-device-staff.ts';
import type { ScanStaffRow } from './repo-staff.ts';

import { STAFF_IDLE_MS, STAFF_MAX_MS, staffLimitsOf } from './staff-limits.ts';

export { STAFF_IDLE_MS, STAFF_MAX_MS };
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
}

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
    role: staff.role,
    updatedAt: staff.updatedAt,
    pinResetRequired: staff.pinResetRequired,
  };
}
