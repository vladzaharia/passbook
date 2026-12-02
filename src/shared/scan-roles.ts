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

/** The admin-set device type: a view on one paired credential. Trust stays `device_role`. */
export const DEVICE_TYPES = ['scanner', 'operator', 'customer', 'kiosk', 'monitor'] as const;
export type DeviceType = (typeof DEVICE_TYPES)[number];
export const isDeviceType = (value: unknown): value is DeviceType =>
  (DEVICE_TYPES as readonly unknown[]).includes(value);

export interface DeviceTypeColumns {
  deviceRole: 'scan' | 'customer' | 'monitor' | 'kiosk';
  surface: 'phone' | 'operator' | 'customer' | 'desk';
}

// A Kiosk ignores `surface`; `phone` keeps a row whose role alone is changed at the lesser Scanner. Existing kiosk rows with `auto` still read as Kiosk: `typeOf` reads the role first.
const COLUMNS: Record<DeviceType, DeviceTypeColumns> = {
  scanner: { deviceRole: 'scan', surface: 'phone' },
  operator: { deviceRole: 'scan', surface: 'operator' },
  customer: { deviceRole: 'customer', surface: 'customer' },
  monitor: { deviceRole: 'monitor', surface: 'desk' },
  kiosk: { deviceRole: 'kiosk', surface: 'phone' },
};

/** What a switch writes to `scanners.device_role` and `scanning_devices.surface`. */
export const columnsOf = (type: DeviceType): DeviceTypeColumns => COLUMNS[type];

/**
 * The type a stored row reads as. A Staff device reads as Operator only for the explicit `operator`
 * layout; `auto` and any other layout are Scanner, so a default never yields a gated type. Null for a missing or unknown role: fail closed.
 */
export function typeOf(role: unknown, surface: unknown): DeviceType | null {
  if (isKioskRole(role)) return 'kiosk';
  if (isCustomerRole(role)) return 'customer';
  if (isMonitorRole(role)) return 'monitor';
  if (!isStaffDeviceRole(role)) return null;
  return surface === 'operator' ? 'operator' : 'scanner';
}
