import type { KioskDeviceSettings } from '../../../shared/contracts/scan-kiosk.ts';
import {
  ScreenNetworkSchema,
  screenNetworkOf,
} from '../../../shared/contracts/scan-screen-network.ts';
import { isScreenRole } from '../../../shared/scan-roles.ts';
import { ValidationError } from '../../platform/errors.ts';

/**
 * A network list follows the device across a type switch (D07-05): a screen's `settings.network` and a
 * kiosk's own `kiosk.network` are copied to the target's when that one is empty, never over a list it has. A kiosk list the admin sent is kept as sent.
 * Returns the settings to store, or undefined when nothing moves.
 */
export function carryNetwork(
  to: string,
  stored: Record<string, unknown>,
  kioskStored: KioskDeviceSettings | undefined,
  kioskNext: KioskDeviceSettings | undefined,
  kioskGiven: boolean,
): Record<string, unknown> | undefined {
  const screenStored = screenNetworkOf(JSON.stringify(stored));
  if (to === 'kiosk' && screenStored === null)
    throw new ValidationError(
      'Correct this screen’s networks first.',
      [],
      'SCREEN_SETTINGS_INVALID',
    );
  const screen = screenStored?.cidrs ?? [];
  if (
    to === 'kiosk' &&
    !kioskGiven &&
    kioskNext &&
    kioskNext.network.cidrs.length === 0 &&
    screen.length > 0
  )
    return { ...stored, kiosk: { ...kioskNext, network: { cidrs: screen } } };
  // Settings that do not parse as a kiosk's still carry their lock: read it from the raw JSON.
  const rawKiosk = (stored.kiosk as { network?: unknown } | undefined)?.network;
  const kiosk =
    kioskStored?.network.cidrs ?? ScreenNetworkSchema.safeParse(rawKiosk).data?.cidrs ?? [];
  if (isScreenRole(to) && screen.length === 0 && kiosk.length > 0)
    return { ...stored, network: { cidrs: kiosk } };
  return undefined;
}
