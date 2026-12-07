import { useCallback, useEffect, useRef, useState } from 'react';
import {
  type IdentifyEvent,
  type IdentifyState,
  modeOf,
  type ScanMode,
} from '../../machine/identify-state.ts';
import type { ScanRuntime } from '../../platform/runtime.ts';
import type { From, OpenOptions } from '../operator-open.ts';
import { addLook, entryOf, type LookEntry } from './look-model.ts';

type Send = (event: IdentifyEvent) => void;

/**
 * Look up on the console: the mode, the open result and this device's own log of looks. A look
 * reads a person and nothing more: with the mode on, opening a row or reading a code looks them up
 * instead of opening a record that acts.
 */
export function useLookUp({
  state,
  send,
  runtime,
  setQuery,
  openRaw,
  closeRaw,
}: {
  state: { identify?: IdentifyState | undefined };
  send: Send;
  runtime: Pick<ScanRuntime, 'emit'>;
  setQuery: (q: string) => void;
  openRaw: (passId: string, from: From, opts?: OpenOptions) => void;
  closeRaw: () => void;
}) {
  const mode = modeOf(state);
  const canLook = state.identify?.access?.allowed === true;
  const view = state.identify?.view ?? null;
  const looking = mode === 'identify' && view !== null;
  const [log, setLog] = useState<LookEntry[]>([]);
  const seen = useRef<string | null>(null);
  useEffect(() => {
    if (view?.s !== 'record' || seen.current === view.result.id) return;
    seen.current = view.result.id;
    const entry = entryOf(view.result);
    if (entry) setLog((rows) => addLook(rows, entry));
  }, [view]);
  const identifying = mode === 'identify';
  const open = useCallback(
    (passId: string, from: From, opts?: OpenOptions) => {
      if (!identifying) return openRaw(passId, from, opts);
      setQuery('');
      runtime.emit({ method: 'manual', passId });
    },
    [identifying, openRaw, setQuery, runtime],
  );
  const hasView = view !== null;
  const close = useCallback(() => {
    closeRaw();
    if (hasView) send({ type: 'identify.close' });
  }, [closeRaw, hasView, send]);
  const setMode = useCallback(
    (next: ScanMode) => send({ type: 'identify.mode', mode: next }),
    [send],
  );
  const checkIn = useCallback(
    (passId: string) => send({ type: 'identify.checkin', passId }),
    [send],
  );
  // N has a person to write on only when the look found one.
  const noteable = view?.s === 'record' && Boolean(view.result.record);
  return { mode, canLook, view, looking, noteable, log, open, close, setMode, checkIn };
}
