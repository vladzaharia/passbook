import type { ScanSession } from '../../../shared/contracts/scan-session.ts';
import { cameraOf } from '../../../shared/scan-defaults.ts';
import { cameraKey, ownCamera } from './camera-preference.ts';
import { duoPosture, type Layout } from './duo-division.ts';
import { effectiveInputs } from './effective-inputs.ts';
import { CONSOLE_WIDE, consoleSurface } from './local-surface.ts';
import { segmentLayout } from './viewport-segments.ts';

/** The camera's default is the person's last choice here, then the staff `cameraDefault`, then the scanner's. */
function cameraChoice(session: ScanSession, scanner: ScanSession['scanner']): 'on' | 'off' | null {
  const own =
    ownCamera(cameraKey(scanner?.id, session.staff?.id)) ?? session.staff?.cameraDefault ?? null;
  if (own) return own;
  return scanner && cameraOf(scanner.settings) === 'off' ? 'off' : null;
}

/**
 * The camera is one input beside the others: a reader, a barcode engine or NFC no longer turns it
 * off. Only the camera switch (`inputs.camera`, or the plan) removes it, then the person's choice.
 */
export function cameraDisabledFor(session: ScanSession, scanner: ScanSession['scanner']): boolean {
  if (!effectiveInputs(session, scanner).camera) return true;
  return cameraChoice(session, scanner) === 'off';
}

/**
 * The console itself is on screen: an operator surface outside the duo layout, judged from the
 * window now. Its camera starts on the Camera tap only, and its loop starts on load.
 */
export const consoleOnScreen = (s: ScanSession, layout: Layout | undefined) =>
  consoleSurface(s, window.matchMedia?.(CONSOLE_WIDE).matches ?? false) &&
  !duoPosture(layout ?? segmentLayout());
