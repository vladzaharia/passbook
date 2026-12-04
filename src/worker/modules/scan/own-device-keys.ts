import type { Logger } from '../../platform/log.ts';

const OWN_KEYS = ['kiosk', 'reloadedAt', 'network'] as const;

/** A device's own settings, which the session schema strips; they stay on every row so a later switch to Kiosk finds them. A corrupt row keeps none. */
export function ownDeviceKeys(raw: string, log: Logger): Record<string, unknown> {
  let own: Record<string, unknown>;
  try {
    own = JSON.parse(raw) as Record<string, unknown>;
  } catch {
    log.warn('scan.device_settings_unreadable', { code: 'SCAN_DEVICE_SETTINGS_UNREADABLE' });
    return {};
  }
  return Object.fromEntries(
    OWN_KEYS.flatMap((key) => (own?.[key] === undefined ? [] : [[key, own[key]]])),
  );
}
