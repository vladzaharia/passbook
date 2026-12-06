import { useCallback, useState } from 'react';
import type { ScanApi } from '../../api/scan-api.ts';
import { isExpectedHelpError, logHelpError } from '../../help/help-log.ts';
import { useHelp } from '../../help/use-help.ts';
import type { Hub } from '../floor/use-hub.ts';

export type CallState = 'idle' | 'waiting' | 'claimed' | 'none';

export interface CallManager {
  /** Help is available to this device: otherwise nothing is drawn. */
  visible: boolean;
  state: CallState;
  /** The responder's name once they chose to come. */
  name: string | undefined;
  /** When the request was raised, server time. */
  raisedAt: number | null;
  /** A tap is in flight. */
  busy: boolean;
  send(): void;
  cancel(): void;
  note(text: string): Promise<void>;
}

const failed = (code: string) => (error: unknown) => {
  if (!isExpectedHelpError(error)) logHelpError(code, error);
};

/**
 * The Operator's Call manager: one tap raises `scanner_help`, the store follows it. Handled,
 * cancelled and expired read as idle. Hidden while the session is closed or the device is offline.
 */
export function useCallManager(o: {
  api: ScanApi;
  hub: Pick<Hub, 'connect' | 'up'>;
  enabled: boolean;
}): CallManager {
  const { store, snapshot } = useHelp({
    api: o.api,
    hub: o.hub,
    responder: false,
    enabled: o.enabled,
  });
  const [busy, setBusy] = useState(false);
  const help = snapshot.scannerHelp;
  const state: CallState =
    help.s === 'waiting' || help.s === 'claimed' || help.s === 'none' ? help.s : 'idle';
  const raisedAt =
    state === 'idle'
      ? null
      : (snapshot.mine.find((r) => r.topic === 'scanner_help')?.raisedAt ?? null);
  const send = useCallback(() => {
    setBusy(true);
    store
      .raiseScannerHelp()
      .catch(failed('scan.help.raise_failed'))
      .finally(() => setBusy(false));
  }, [store]);
  const cancel = useCallback(() => {
    store.cancelScannerHelp().catch(failed('scan.help.cancel_failed'));
  }, [store]);
  const note = useCallback(
    (text: string) => store.addScannerHelpNote(text).catch(failed('scan.help.note_failed')),
    [store],
  );
  return {
    visible: o.enabled,
    state,
    name: help.s === 'claimed' ? help.name : undefined,
    raisedAt,
    busy,
    send,
    cancel,
    note,
  };
}
