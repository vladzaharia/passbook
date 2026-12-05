import type { ScanningDeviceRow } from './repo-scanning-devices.ts';
import { hash53 } from './scan-epochs.ts';

/** A digest of what an admin edits (name, surface, overrides): a device's own writes (staff sign-in, heartbeat) never move it. */
export const deviceConfigRevision = (row: ScanningDeviceRow): number =>
  hash53(
    JSON.stringify([
      row.name,
      row.surface,
      row.overrides,
      row.input_mode,
      row.nfc_reader,
      ...(row.device_role === 'kiosk' ? [kioskOf(row)] : []),
    ]),
  );

/** A kiosk's stored `settings.kiosk`, as stored; null when it has none. */
export const kioskOf = (row: ScanningDeviceRow): Record<string, unknown> | null => {
  try {
    const stored = (JSON.parse(row.settings) as { kiosk?: Record<string, unknown> }).kiosk;
    return stored ?? null;
  } catch {
    return null;
  }
};
