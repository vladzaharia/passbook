import type { KioskDeviceSettings } from '../../../shared/contracts/scan-kiosk.ts';
import { screenNetworkOf } from '../../../shared/contracts/scan-screen-network.ts';
import { isScreenRole } from '../../../shared/scan-roles.ts';

/**
 * A network list follows the device across a type switch (D07-05): a screen's `settings.network` and a
 * kiosk's own `kiosk.network` are copied to the target's when that one is empty, never over a list it has.
 * Returns the settings to store, or undefined when nothing moves.
 */
export function carryNetwork(
  to: string,
  stored: Record<string, unknown>,
  kioskStored: KioskDeviceSettings | undefined,
  kioskNext: KioskDeviceSettings | undefined,
): Record<string, unknown> | undefined {
  const screen = screenNetworkOf(JSON.stringify(stored))?.cidrs ?? [];
  if (to === 'kiosk' && kioskNext && kioskNext.network.cidrs.length === 0 && screen.length > 0)
    return { ...stored, kiosk: { ...kioskNext, network: { cidrs: screen } } };
  const kiosk = kioskStored?.network.cidrs ?? [];
  if (isScreenRole(to) && screen.length === 0 && kiosk.length > 0)
    return { ...stored, network: { cidrs: kiosk } };
  return undefined;
}
