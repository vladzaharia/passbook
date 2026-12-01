/**
 * Device role predicates. Each takes any value and is true only for its own role, so a missing,
 * unknown or future role is false everywhere: fail closed. Never compare a device role to a
 * literal elsewhere (`tools/check-device-roles.ts`). `!== 'scan'` is not "screen": a kiosk is neither.
 */

/** A device that only shows (customer screen, monitor). */
export const isScreenRole = (role: unknown): role is 'customer' | 'monitor' =>
  role === 'customer' || role === 'monitor';
/** A Staff device: the only role that trusts the signed-in person with a staff `ScanResult`. */
export const isStaffDeviceRole = (role: unknown): role is 'scan' => role === 'scan';
/** An unattended guest device. It scans, but never as staff. */
export const isKioskRole = (role: unknown): role is 'kiosk' => role === 'kiosk';
/** The guest-facing screen. */
export const isCustomerRole = (role: unknown): role is 'customer' => role === 'customer';
/** The staff-facing watch screen. */
export const isMonitorRole = (role: unknown): role is 'monitor' => role === 'monitor';
