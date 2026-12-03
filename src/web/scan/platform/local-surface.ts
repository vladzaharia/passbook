import type { ScanSession } from '../../../shared/contracts/scan-session.ts';
import { CONSOLE_MIN_HEIGHT, CONSOLE_MIN_WIDTH } from '../../../shared/scan-surfaces.ts';

/** The Console's floor in CSS px (design D7): from 900 wide, and tall enough that a landscape phone stays Handheld. */
export const CONSOLE_WIDE = `(min-width: ${CONSOLE_MIN_WIDTH}px) and (min-height: ${CONSOLE_MIN_HEIGHT}px)`;

/**
 * Whether the Console is the layout. An `auto` device follows the window it is in, so rotation,
 * split-screen and a fold re-lay-out at once, offline too; a pinned choice or a server surface the
 * window cannot judge keeps the server's value. Handheld is always allowed.
 */
export function consoleSurface(session: ScanSession, wide: boolean): boolean {
  const device = session.workspace?.device;
  if (!device) return false;
  // Without the plan's allowed list the window cannot judge: the server's value stands.
  if (
    device.surface === 'auto' &&
    device.effectiveSurface !== null &&
    device.allowedSurfaces?.includes('operator')
  )
    return wide;
  return device.effectiveSurface === 'operator';
}
