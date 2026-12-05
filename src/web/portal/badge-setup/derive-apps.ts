import {
  availableScannerApps,
  type ScannerAppChannel,
  type ScannerAppPlatform,
} from '@/shared/scanner-apps.ts';
import { isAndroid, type PassDevice } from '../../../shared/device.ts';

export type AppChannel = ScannerAppChannel & { url: string };

/** The phone platform of this device; a Mac, an iPad or a desktop has none. */
export function phonePlatform(device: PassDevice): ScannerAppPlatform | null {
  if (device === 'iphone') return 'ios';
  return isAndroid(device) ? 'android' : null;
}

/** This phone's channels first (public before sideload), the other platform's after. */
export function appsFor(device: PassDevice): { mine: AppChannel[]; other: AppChannel[] } {
  const own = phonePlatform(device);
  const all = availableScannerApps();
  const rank = (a: AppChannel) => (a.availability === 'public' ? 0 : 1);
  const sorted = [...all].sort((a, b) => rank(a) - rank(b));
  return {
    mine: sorted.filter((a) => a.platform === own),
    other: sorted.filter((a) => a.platform !== own),
  };
}
