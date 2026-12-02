import type { ScanSession } from '../../../shared/contracts/scan-session.ts';
import { getNativeCapabilities } from './native-capabilities.ts';

/**
 * A device with a native reader scans without the camera. An operator surface keeps it: the console
 * offers it on a tap and never starts it on its own.
 */
export function cameraDisabledFor(session: ScanSession, scanner: ScanSession['scanner']): boolean {
  const layout =
    getNativeCapabilities()?.layout ?? session.workspace?.device.capabilities?.native?.layout;
  if (layout?.posture === 'unfolded' || layout?.posture === 'half-folded') return false;
  const native = getNativeCapabilities() ?? session.workspace?.device.capabilities?.native;
  if (scanner?.settings.reader === 'barcode')
    return session.workspace?.device.capabilities?.nativeBarcode ?? native?.platform === 'android';
  return scanner?.settings.reader === 'nfc' && (native?.vas.available ?? false);
}

/** On the console the camera starts on its Camera tap only: no Start, resume, read or setting does. */
export const cameraOnTapOnly = (s: ScanSession) =>
  s.workspace?.device.effectiveSurface === 'operator';
