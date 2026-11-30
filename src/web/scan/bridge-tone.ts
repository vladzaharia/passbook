import { SCREEN, type ScreenTone } from './result/screen-look.ts';

const BRIDGE: readonly ScreenTone[] = [
  'ready',
  'checking',
  'accepted',
  'checkedOut',
  'rejected',
  'failed',
];

/** The native bridge's status words onto a Screen tone. Status and branding only: no name, no reason. */
export function toneOfStatus(status: string): ScreenTone {
  return (BRIDGE as readonly string[]).includes(status) && status in SCREEN
    ? (status as ScreenTone)
    : 'ready';
}
