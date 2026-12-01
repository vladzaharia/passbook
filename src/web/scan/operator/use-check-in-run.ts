import { useCallback, useRef } from 'react';
import type { ScanOutcome } from '../machine/types.ts';
import type { ScanRuntime } from '../platform/runtime.ts';
import { checkInActionOf } from './operator-model.ts';
import { focusHeading, searchField, settleFocusSoon } from './workspace/focus.ts';

/**
 * The one-tap check in: open a pass, wait for its own read, then run its open check in. It is one
 * run per pass at a time, so a second chord or a double click cannot check the person in twice.
 */
export function useCheckInRun(runtime: ScanRuntime, touchRef: { current: boolean }) {
  /** The pass whose read starts the run. */
  const waiting = useRef<string | null>(null);
  /** The pass the run last checked in, until the query changes or an undo. */
  const done = useRef<string | null>(null);

  /** False when this pass is already waiting or was just checked in. */
  const begin = useCallback((passId: string, busy: boolean) => {
    if (busy || waiting.current === passId || done.current === passId) return false;
    waiting.current = passId;
    return true;
  }, []);
  const cancel = useCallback(() => {
    waiting.current = null;
  }, []);
  const reset = useCallback(() => {
    done.current = null;
  }, []);
  const pending = useCallback(() => waiting.current !== null, []);

  const resolved = useCallback(
    (passId: string, outcome: ScanOutcome) => {
      if (waiting.current !== passId) return;
      waiting.current = null;
      const actionId = checkInActionOf(outcome);
      if (actionId && outcome.card) {
        done.current = passId;
        runtime.checkIn(outcome.card, actionId);
      }
      if (touchRef.current) return;
      // Keys: a check in leaves the operator in the field, query selected; a record that stayed shut
      // for a lock or a family takes the heading.
      if (actionId) settleFocusSoon(searchField);
      else requestAnimationFrame(focusHeading);
    },
    [runtime, touchRef],
  );

  return { begin, cancel, reset, pending, resolved };
}
