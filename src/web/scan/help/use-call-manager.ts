import { useCallback, useEffect, useRef, useState } from 'react';
import type { ScanSession } from '../../../shared/contracts/scan-session.ts';
import { sessionHelpAvailable } from '../../../shared/contracts/scan-session-help.ts';
import { SCAN_HELP_COPY } from '../../../shared/copy/scan-help.ts';
import { isStaffDeviceRole } from '../../../shared/scan-roles.ts';
import { toast } from '../../ui/toaster.tsx';
import { fill } from '../ui/copy.ts';
import type { ScannerHelpState } from './requester.ts';
import type { UseHelp } from './use-help.ts';

/** The handheld scanner can call a manager: paired, session open, the server says help is available, not a Screen or kiosk. */
export function callManagerAvailable(session: ScanSession, online: boolean): boolean {
  return (
    online &&
    session.principal === 'scanner' &&
    session.state === 'ready' &&
    isStaffDeviceRole(session.scanner?.deviceRole) &&
    sessionHelpAvailable(session)
  );
}

/** What the bar shows: the button's ring and the tab. Handled, cancelled and expired clear it. */
export type CallStatus = 'idle' | 'waiting' | 'claimed' | 'none';

export const callStatusOf = (s: ScannerHelpState): CallStatus =>
  s.s === 'waiting' || s.s === 'claimed' || s.s === 'none' ? s.s : 'idle';

export interface CallManagerHandle {
  status: CallStatus;
  /** The responder's name once they chose to come. */
  name: string | undefined;
  /** When the call was raised, server time; null while idle. */
  raisedAt: number | null;
  busy: boolean;
  /** The server refused the call because help is off here: the button goes away. */
  off: boolean;
  call(): void;
  cancel(): Promise<boolean>;
  /** True when the note was added; false when it failed, so the caller keeps the text. */
  note(text: string): Promise<boolean>;
}

/** Codes that mean this venue has no help to call. */
const HELP_OFF_CODES: readonly string[] = ['HELP_FORBIDDEN', 'HELP_NOT_NEEDED'];
export const isHelpOff = (error: unknown): boolean =>
  typeof error === 'object' &&
  error !== null &&
  'code' in error &&
  typeof error.code === 'string' &&
  HELP_OFF_CODES.includes(error.code);

/** The line for a live call: the tab's words, or the sheet's with the time. */
export function callLine(status: CallStatus, name: string | undefined, time?: string): string {
  const C = SCAN_HELP_COPY.requester;
  if (status === 'none') return C.callNone;
  if (status === 'claimed') {
    if (time) return fill(C.callComing, { time });
    return name ? fill(C.claimedBy, { name }) : C.claimed;
  }
  return time ? fill(C.callElapsed, { time }) : C.callWaiting;
}

/** How long "No manager online" shows before the bar gets its controls back. */
export const NONE_HOLD_MS = 3000;

/** The scanner's Call manager: reads the device's one help store, scanner_help request only. */
type Referral = { dispatchRef: string; expiresAt: number } | null;
export function useCallManager(
  { store, snapshot }: UseHelp,
  takeReferral?: () => Referral | Promise<Referral>,
  enabled = true,
): CallManagerHandle {
  const [busy, setBusy] = useState(false);
  const [off, setOff] = useState(false);
  const [held, setHeld] = useState(false);
  const help = snapshot.scannerHelp;
  const live = callStatusOf(help);
  const status = live === 'idle' && held ? 'none' : live;
  const run = useCallback(async (op: () => Promise<unknown>): Promise<boolean> => {
    setBusy(true);
    try {
      await op();
      return true;
    } catch (error) {
      if (error instanceof DOMException && error.name === 'AbortError') return false;
      if (isHelpOff(error)) setOff(true);
      else toast.error(error, SCAN_HELP_COPY.requester.callFailed);
      return false;
    } finally {
      setBusy(false);
    }
  }, []);
  // Nobody can answer: say so at once, release the request so it holds no slot, and fold after a moment.
  const cancelNone = useRef(store.cancelScannerHelp);
  cancelNone.current = store.cancelScannerHelp;
  const isNone = enabled && live === 'none';
  const holdTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useEffect(() => {
    if (!isNone) return;
    setHeld(true);
    clearTimeout(holdTimer.current);
    holdTimer.current = setTimeout(() => setHeld(false), NONE_HOLD_MS);
    void run(() => cancelNone.current());
  }, [isNone, run]);
  useEffect(() => () => clearTimeout(holdTimer.current), []);
  const raisedAt =
    status === 'idle'
      ? null
      : (snapshot.mine.find((r) => r.topic === 'scanner_help')?.raisedAt ?? null);
  return {
    status,
    name: help.s === 'claimed' ? help.name : undefined,
    raisedAt,
    busy,
    off,
    call: () =>
      void run(async () => {
        const referral = await takeReferral?.();
        return store.raiseScannerHelp(referral ? { referral } : {});
      }),
    cancel: () => run(() => store.cancelScannerHelp()),
    note: (text) => run(() => store.addScannerHelpNote(text)),
  };
}
