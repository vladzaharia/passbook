import type { Logger } from '../../platform/log.ts';

const OWN_KEYS = ['kiosk', 'reloadedAt'] as const;

/** A device's own settings, which the session schema strips; they stay on every row so a later switch to Kiosk finds them. A corrupt row keeps none. */
export function ownDeviceKeys(
  raw: string,
  log: Logger,
  ref: { orgId: string; scannerId: string },
): Record<string, unknown> {
  let own: unknown;
  try {
    own = JSON.parse(raw);
  } catch {
    own = undefined;
  }
  if (typeof own !== 'object' || own === null || Array.isArray(own)) {
    log.error('scan.device_settings_unreadable', {
      ...ref,
      code: 'SCAN_DEVICE_SETTINGS_UNREADABLE',
    });
    return {};
  }
  const keys = own as Record<string, unknown>;
  return Object.fromEntries(
    OWN_KEYS.flatMap((key) => (keys[key] === undefined ? [] : [[key, keys[key]]])),
  );
}
