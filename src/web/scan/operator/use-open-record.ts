import { type Dispatch, type MutableRefObject, useCallback } from 'react';
import type { ScanEvent } from '../machine/types.ts';
import type { OperatorEvent, OperatorState } from './operator-model.ts';
import type { From, OpenOptions } from './operator-open.ts';
import type { useCheckInRun } from './use-check-in-run.ts';
import { focusAfterBack, focusAfterClose, focusHeading, rowKeyOfFocus } from './workspace/focus.ts';

/** Open a pass or close the record, and keep the one-tap run in step with both. */
export function useOpenRecord({
  run: { begin, cancel, loadedOf, waitingOn, resolved },
  latest,
  opener,
  touchRef,
  compactRef,
  send,
  machine,
}: {
  run: ReturnType<typeof useCheckInRun>;
  latest: MutableRefObject<{ busy: boolean; ui: OperatorState }>;
  opener: MutableRefObject<string | null>;
  touchRef: { current: boolean };
  /** Under 1024 px closing is Back: the list comes forward and focus returns to the opener. */
  compactRef: { current: boolean };
  send: Dispatch<OperatorEvent>;
  machine: Dispatch<ScanEvent>;
}) {
  const open = useCallback(
    (passId: string, from: From, opts?: OpenOptions) => {
      const one = opts?.run === 'primary-if-check-in';
      // Open, not loaded and not waiting: its read failed, and nothing will come of another run.
      const shown = latest.current.ui.record;
      if (
        one &&
        shown?.kind === 'pass' &&
        shown.passId === passId &&
        !loadedOf(passId) &&
        !waitingOn(passId)
      )
        return;
      // The run is the same pass twice (a double click, a repeated chord): the first one stands.
      if (one && !begin(passId, latest.current.busy)) return;
      if (!one) cancel();
      // The record is already open and loaded: no read will come, so the run starts from it.
      const loaded = one ? loadedOf(passId) : null;
      if (loaded) resolved(passId, loaded);
      // Touch has no field to go back to: the row that opened it, or the panel. A tap does not
      // focus the row, so compact's Back takes the tapped row's key from the caller.
      const tapped = compactRef.current ? opts?.opener : undefined;
      opener.current =
        from === 'search' && !touchRef.current ? 'search' : (tapped ?? rowKeyOfFocus());
      send({ t: 'open', ref: { kind: 'pass', passId, from } });
      // A one-tap run from the field keeps the operator there; its read settles focus.
      if (!(one && !touchRef.current)) requestAnimationFrame(focusHeading);
    },
    [begin, cancel, loadedOf, waitingOn, resolved, latest, opener, touchRef, compactRef, send],
  );
  const close = useCallback(() => {
    const from = opener.current;
    opener.current = null;
    cancel();
    send({ t: 'close', resetHighlight: touchRef.current });
    machine({ type: 'dismiss' });
    const after = compactRef.current ? focusAfterBack : focusAfterClose;
    requestAnimationFrame(() => after(from, touchRef.current));
  }, [machine, cancel, opener, touchRef, compactRef, send]);
  return { open, close };
}
