import type { ScanSession } from '../../../shared/contracts/scan-session.ts';
import type { NativeScannerCapabilities } from '../../../shared/contracts/scanning-sessions.ts';
import { getNativeCapabilities } from './native-capabilities.ts';

type Layout = NativeScannerCapabilities['layout'];

/** An unfolded or half-folded Duo shows the duo panel, not the console. */
export const duoPosture = (layout: Layout | undefined) =>
  layout?.posture === 'unfolded' || layout?.posture === 'half-folded';

/**
 * A device with a native reader scans without the camera. An operator surface keeps it: the console
 * offers it on a tap and never starts it on its own.
 */
export function cameraDisabledFor(session: ScanSession, scanner: ScanSession['scanner']): boolean {
  const layout =
    getNativeCapabilities()?.layout ?? session.workspace?.device.capabilities?.native?.layout;
  if (duoPosture(layout)) return false;
  const native = getNativeCapabilities() ?? session.workspace?.device.capabilities?.native;
  if (scanner?.settings.reader === 'barcode')
    return session.workspace?.device.capabilities?.nativeBarcode ?? native?.platform === 'android';
  return scanner?.settings.reader === 'nfc' && (native?.vas.available ?? false);
}

/**
 * The console itself is on screen: an operator surface outside the duo layout. Its camera starts on
 * the Camera tap only, and its loop starts on load.
 */
export const consoleOnScreen = (s: ScanSession, layout: Layout | undefined) =>
  s.workspace?.device.effectiveSurface === 'operator' && !duoPosture(layout);
