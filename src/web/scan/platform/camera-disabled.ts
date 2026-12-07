import type { ScanSession } from '../../../shared/contracts/scan-session.ts';
import { cameraOf } from '../../../shared/scan-defaults.ts';
import { cameraKey, ownCamera } from './camera-preference.ts';
import { duoPosture, type Layout } from './duo-division.ts';
import { CONSOLE_WIDE, consoleSurface } from './local-surface.ts';
import { getNativeCapabilities } from './native-capabilities.ts';
import { segmentLayout } from './viewport-segments.ts';

/**
 * The camera's default is the person's last choice here, then the staff `cameraDefault`, then the
 * scanner's. A choice of `on` or `off` decides alone; only the scanner's `on` is a default that
 * leaves a native reader's rule below in force.
 */
function cameraChoice(session: ScanSession, scanner: ScanSession['scanner']): 'on' | 'off' | null {
  const own =
    ownCamera(cameraKey(scanner?.id, session.staff?.id)) ?? session.staff?.cameraDefault ?? null;
  if (own) return own;
  return scanner && cameraOf(scanner.settings) === 'off' ? 'off' : null;
}

/**
 * A device with a native reader scans without the camera. An operator surface keeps it: the console
 * offers it on a tap and never starts it on its own.
 */
export function cameraDisabledFor(session: ScanSession, scanner: ScanSession['scanner']): boolean {
  const chosen = cameraChoice(session, scanner);
  if (chosen) return chosen === 'off';
  const layout =
    getNativeCapabilities()?.layout ?? session.workspace?.device.capabilities?.native?.layout;
  if (duoPosture(layout)) return false;
  const native = getNativeCapabilities() ?? session.workspace?.device.capabilities?.native;
  if (scanner?.settings.reader === 'barcode')
    return session.workspace?.device.capabilities?.nativeBarcode ?? native?.platform === 'android';
  return scanner?.settings.reader === 'nfc' && (native?.vas.available ?? false);
}

/**
 * The console itself is on screen: an operator surface outside the duo layout, judged from the
 * window now. Its camera starts on the Camera tap only, and its loop starts on load.
 */
export const consoleOnScreen = (s: ScanSession, layout: Layout | undefined) =>
  consoleSurface(s, window.matchMedia?.(CONSOLE_WIDE).matches ?? false) &&
  !duoPosture(layout ?? segmentLayout());
