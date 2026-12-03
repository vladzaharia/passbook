import type { ScanSession } from '../../../shared/contracts/scan-session.ts';

/** The Console's floor in CSS px (design D7): from 900 wide, and tall enough that a landscape phone stays Handheld. */
export const CONSOLE_WIDE = '(min-width: 900px) and (min-height: 480px)';

/**
 * Whether the Console is the layout. An `auto` device follows the window it is in, so rotation,
 * split-screen and a fold re-lay-out at once, offline too; a pinned choice or a server surface the
 * window cannot judge keeps the server's value. Handheld is always allowed.
 */
export function consoleSurface(session: ScanSession, wide: boolean): boolean {
  const device = session.workspace?.device;
  if (!device) return false;
  const allowed = device.allowedSurfaces ?? ['phone', 'operator'];
  if (device.surface === 'auto' && device.effectiveSurface !== null && allowed.includes('operator'))
    return wide;
  return device.effectiveSurface === 'operator';
}
