import type { Logger } from '../../platform/log.ts';

const OWN_KEYS = ['kiosk', 'reloadedAt', 'network'] as const;

/** A device's own settings, which the session schema strips; they stay on every row so a later switch to Kiosk finds them. Null when the row is unreadable: the caller refuses or leaves the row alone, so a network lock is never dropped. */
export function ownDeviceKeys(
  device: { settings: string; org_id: string; scanner_id: string },
  log: Logger,
): Record<string, unknown> | null {
  let own: unknown;
  try {
    own = JSON.parse(device.settings);
  } catch {
    own = undefined;
  }
  if (typeof own !== 'object' || own === null || Array.isArray(own)) {
    log.error('scan.device_settings_unreadable', {
      orgId: device.org_id,
      scannerId: device.scanner_id,
      code: 'SCAN_DEVICE_SETTINGS_UNREADABLE',
    });
    return null;
  }
  const keys = own as Record<string, unknown>;
  return Object.fromEntries(
    OWN_KEYS.flatMap((key) => (keys[key] === undefined ? [] : [[key, keys[key]]])),
  );
}
