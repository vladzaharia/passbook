import type { z } from 'zod';
import type {
  ReportedScanDeviceCapabilities,
  ScanDeviceCapabilities,
  ScanSurface,
  ScanSurfaceChoice,
} from './contracts/scan-device.ts';
import type { DeviceRoleSchema } from './contracts/scanners.ts';
import { isCustomerRole, isMonitorRole } from './scan-roles.ts';

type DeviceRole = z.infer<typeof DeviceRoleSchema>;
/** Narrowest CSS px width at which the Console (Operator) works; below it the Handheld takes over. 640 since 2026-12-02 (portrait iPads and fold inner screens get the Console). */
export const CONSOLE_MIN_WIDTH = 640;
/** Shortest CSS px height for the Console: a landscape phone stays on the Handheld. */
export const CONSOLE_MIN_HEIGHT = 480;
const ALL_SURFACES: readonly ScanSurface[] = ['phone', 'operator'];
type ScreenOrStaff = Exclude<DeviceRole, 'kiosk'>;

export function reportedCapabilities(raw: ReportedScanDeviceCapabilities): ScanDeviceCapabilities {
  const surfaces: ScanSurface[] = ['phone', 'operator'];
  return {
    ...raw,
    surfaces,
    preferred:
      raw.width >= CONSOLE_MIN_WIDTH && raw.height >= CONSOLE_MIN_HEIGHT ? 'operator' : 'phone',
  };
}

/**
 * A Staff device's layout. `auto` picks only among `allowed`, the layouts the plan allows
 * (Console needs `scanning.desk`, surface model §5); Handheld is always allowed.
 */
export function surfaceFor(
  choice: ScanSurfaceChoice,
  capabilities: ScanDeviceCapabilities | null,
  allowed: readonly ScanSurface[] = ALL_SURFACES,
): ScanSurface {
  if (choice !== 'auto') return choice;
  const preferred = capabilities?.preferred ?? 'phone';
  return allowed.includes(preferred) ? preferred : 'phone';
}

/**
 * What `scanning_devices.surface` stores until SD12's migration: the old screen layouts
 * (`customer`, `desk`) mark a Customer screen and a Monitor. Storage only, never the wire.
 */
export type StoredSurface = ScanSurfaceChoice | 'desk' | 'customer';
export type StoredEffectiveSurface = ScanSurface | 'desk' | 'customer';

export function storedSurfaceFor(
  stored: string,
  capabilities: ScanDeviceCapabilities | null,
): StoredEffectiveSurface {
  if (stored === 'customer') return 'customer';
  if (stored === 'desk') return 'desk';
  if (stored === 'operator') return 'operator';
  return stored === 'auto' ? surfaceFor('auto', capabilities) : 'phone';
}
/** Fails closed: a layout this does not know, `auto` included, names no role. A device's role is its `device_role`. */
export const roleOfStoredSurface = (surface: string): ScreenOrStaff | null =>
  surface === 'customer'
    ? 'customer'
    : surface === 'desk'
      ? 'monitor'
      : surface === 'phone' || surface === 'operator'
        ? 'scan'
        : null;
/** The stored layout for a new device of this kind. */
export const storedSurfaceOf = (
  role: ScreenOrStaff,
  surface: ScanSurfaceChoice | undefined,
): StoredSurface =>
  isCustomerRole(role) ? 'customer' : isMonitorRole(role) ? 'desk' : (surface ?? 'auto');
/** The wire layout of a stored device: null on a Screen. */
export const wireSurface = <T extends string>(stored: T): Exclude<T, 'desk' | 'customer'> | null =>
  stored === 'desk' || stored === 'customer' ? null : (stored as Exclude<T, 'desk' | 'customer'>);

export const SCAN_SURFACE_LABELS: Record<ScanSurfaceChoice, string> = {
  auto: 'Automatic',
  phone: 'Handheld',
  operator: 'Console',
};
export const DEVICE_KIND_LABELS: Record<DeviceRole, string> = {
  scan: 'Staff device',
  customer: 'Customer screen',
  monitor: 'Monitor',
  kiosk: 'Kiosk',
};
