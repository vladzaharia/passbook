import { PAUSED_COPY } from '../../../shared/copy/scan-paused.ts';
import { ADD_SCANNER_LABEL } from '../../../shared/copy/scan-setup.ts';
/** Boot and Start strings that `SCAN_COPY` does not carry (SD 5.1). Everything else reads SCAN_COPY. */
export const UI_COPY = {
  scanPairingCode: 'Scan QR',
  pairType: 'Type code',
  pairNotCode: 'Not a pairing code.',
  pairCameraBlocked: 'Camera is blocked. Allow it in settings, or type the code.',
  pairCameraNone: 'No camera found. Type the code.',
  managerSignIn: 'Manager sign-in',
  manage: 'Manage',
  addScanner: ADD_SCANNER_LABEL,
  signOutPolaris: 'Sign out of Polaris ID',
  confirmTitle: 'Join {session}?',
  confirmLine: '{org} · {mode}',
  paired: 'Paired as {scanner}.',
  scanAsAdmin: 'Scan as admin',
  organization: 'Organization',
  event: 'Event',
  templates: 'Templates',
  continue: 'Continue',
  switchToTest: 'Switch to Test',
  switchToLive: 'Switch to Live',
  direction: 'Direction',
  dirIn: 'In',
  dirOut: 'Out',
  opens: 'Scanning opens {time}.',
  closed: 'Scanning closed {time}.',
  signIn: 'Sign in',
  starting: 'Starting camera…',
  paused: 'Paused',
  // The session does not say who paused it, and managers and admins both can.
  pausedBy: 'Paused by a manager.',
  chooseEvent: 'Choose event',
  resume: 'Resume',
  offline: 'Offline',
  waiting: 'Waiting for connection',
} as const;

export const pausedLine = (role: keyof typeof PAUSED_COPY.roles | null | undefined): string =>
  role ? fill(PAUSED_COPY.line, { role: PAUSED_COPY.roles[role] }) : PAUSED_COPY.fallback;

export const fill = (text: string, values: Record<string, string | number>): string =>
  text.replace(/\{(\w+)\}/g, (m, k: string) => (k in values ? String(values[k]) : m));
