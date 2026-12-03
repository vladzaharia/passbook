import { isKioskRole } from '../../../shared/scan-roles.ts';

export const STAFF_IDLE_MS = 15 * 60_000;
export const STAFF_MAX_MS = 12 * 3_600_000;
/** A step-up or binding stamp moves at most this often. */
export const STAFF_TOUCH_EVERY_MS = 60_000;
/** An unattended kiosk keeps a staff session short: 60 s idle, 5 minutes in all. */
export const KIOSK_STAFF_IDLE_MS = 60_000;
export const KIOSK_STAFF_MAX_MS = 5 * 60_000;

/** The idle and absolute limits of a staff binding on a device of this role. */
export const staffLimitsOf = (deviceRole: unknown) =>
  isKioskRole(deviceRole)
    ? { idleMs: KIOSK_STAFF_IDLE_MS, maxMs: KIOSK_STAFF_MAX_MS, touchMs: 10_000 }
    : { idleMs: STAFF_IDLE_MS, maxMs: STAFF_MAX_MS, touchMs: 60_000 };
