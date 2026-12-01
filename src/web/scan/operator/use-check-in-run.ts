import { useCallback, useEffect, useRef } from 'react';
import type { ScanOutcome } from '../machine/types.ts';
import type { ScanRuntime } from '../platform/runtime.ts';
import { checkInActionOf } from './operator-model.ts';
import { focusHeading, searchField, settleFocusSoon } from './workspace/focus.ts';

/**
 * The one-tap check in: open a pass, wait for its own read, then run its open check in. It is one
 * run per pass at a time, so a second chord or a double click cannot check the person in twice.
 */
export function useCheckInRun(
  runtime: ScanRuntime,
  touchRef: { current: boolean },
  /** A scan's result is on screen: it replaced whatever was open. */
  live = false,
  /** The device's newest scan: a refused or failed one frees the pass the run last sent. */
  last?: { scanId?: string | null; outcome: { kind: string } },
) {
  /** The pass whose read starts the run. */
  const waiting = useRef<string | null>(null);
  /** The pass the run last checked in, until the query changes or an undo. */
  const done = useRef<string | null>(null);
  /** The open record's own read, kept so a repeat chord on a loaded record runs from it. */
  const loaded = useRef<{ passId: string; outcome: ScanOutcome } | null>(null);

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
  /** True while this pass's read is the one the run waits for. */
  const waitingOn = useCallback(
    (passId: string | null) => passId !== null && waiting.current === passId,
    [],
  );
  /** The record left or its read failed: it will never resolve, so nothing may wait on it. */
  const abandon = useCallback((passId: string) => {
    if (waiting.current === passId) waiting.current = null;
    if (loaded.current?.passId === passId) loaded.current = null;
  }, []);
  /** The read of a pass already open and loaded, when there is one. */
  const loadedOf = useCallback(
    (passId: string) => (loaded.current?.passId === passId ? loaded.current.outcome : null),
    [],
  );
  /** A check in the run sent did not go through: the same pass may be tried again. */
  const settled = useCallback((kind: string) => {
    if (kind === 'refused' || kind === 'system') done.current = null;
  }, []);

  useEffect(() => {
    if (live) waiting.current = null;
  }, [live]);
  const lastKind = last?.outcome.kind;
  // biome-ignore lint/correctness/useExhaustiveDependencies: runs when the newest scan changes
  useEffect(() => {
    if (lastKind) settled(lastKind);
  }, [last?.scanId, lastKind, settled]);

  const resolved = useCallback(
    (passId: string, outcome: ScanOutcome) => {
      loaded.current = { passId, outcome };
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

  return { begin, cancel, reset, waitingOn, abandon, loadedOf, settled, resolved };
}
