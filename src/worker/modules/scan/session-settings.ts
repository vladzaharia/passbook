import type { ScannerSettings } from '../../../shared/contracts/scan.ts';
import type { OrgSettings } from '../settings/service.ts';

/** Hints for sign-in and approval UI only. Each action checks its own uncached policy. */
export function shownBadgeSettings(settings: OrgSettings) {
  if (!settings['scan.badges.enabled']) return {};
  return {
    badges: true,
    levels: { signIn: settings['scan.levels.signIn'], approve: settings['scan.levels.approve'] },
  };
}

/**
 * The settings a device is shown. The locked posture refuses every code kind with an empty set, which the
 * contract rejects (a stored set is never empty): the device shows no set and the door still refuses.
 */
export function shownSettings(settings: ScannerSettings): ScannerSettings {
  if (settings.checkIn?.acceptedCodes?.length !== 0) return settings;
  const { acceptedCodes: _locked, ...checkIn } = settings.checkIn;
  return { ...settings, checkIn };
}
