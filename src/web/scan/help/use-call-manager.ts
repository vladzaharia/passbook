import { useCallback, useState } from 'react';
import type { ScanSession } from '../../../shared/contracts/scan-session.ts';
import { SCAN_HELP_COPY } from '../../../shared/copy/scan-help.ts';
import { isStaffDeviceRole } from '../../../shared/scan-roles.ts';
import { toast } from '../../ui/toaster.tsx';
import type { ScanApi } from '../api/scan-api.ts';
import { useHub } from '../operator/floor/use-hub.ts';
import { fill } from '../ui/copy.ts';
import type { ScannerHelpState } from './requester.ts';
import { useHelp } from './use-help.ts';

/** The handheld scanner can call a manager: paired, session open, approvals on, not a Screen or kiosk. */
export function callManagerAvailable(session: ScanSession, online: boolean): boolean {
  return (
    online &&
    session.principal === 'scanner' &&
    session.state === 'ready' &&
    isStaffDeviceRole(session.scanner?.deviceRole) &&
    session.approvals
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
  cancel(): void;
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

/** The scanner's Call manager: one hub socket and help store for the scanner_help request only. */
export function useCallManager(api: ScanApi, enabled: boolean): CallManagerHandle {
  const hub = useHub(enabled);
  const { store, snapshot } = useHelp({ api, hub, responder: false, enabled });
  const [busy, setBusy] = useState(false);
  const [off, setOff] = useState(false);
  const help = snapshot.scannerHelp;
  const status = callStatusOf(help);
  const run = useCallback(async (op: () => Promise<unknown>): Promise<boolean> => {
    setBusy(true);
    try {
      await op();
      return true;
    } catch (error) {
      if (isHelpOff(error)) setOff(true);
      else toast.error(error, SCAN_HELP_COPY.requester.callFailed);
      return false;
    } finally {
      setBusy(false);
    }
  }, []);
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
    call: () => void run(() => store.raiseScannerHelp()),
    cancel: () => void run(() => store.cancelScannerHelp()),
    note: (text) => run(() => store.addScannerHelpNote(text)),
  };
}
