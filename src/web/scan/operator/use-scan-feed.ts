import { type Dispatch, type MutableRefObject, useEffect, useRef } from 'react';
import type { ScanEvent } from '../machine/types.ts';
import { landingFocus, type OperatorEvent, type OperatorState } from './operator-model.ts';
import { focusHeading, focusLost, focusOutOfCovered, zoneOf } from './workspace/focus.ts';

/** How a scan and the device's own history reach the workspace: focus, held results, fresh lists. */
export function useScanFeed({
  live,
  latest,
  send,
  machine,
  last,
  refresh,
  compactRef,
}: {
  live: boolean;
  latest: MutableRefObject<{ ui: OperatorState }>;
  send: Dispatch<OperatorEvent>;
  machine: Dispatch<ScanEvent>;
  last: { scanId?: string | null; outcome: { kind: string } } | undefined;
  refresh: () => Promise<unknown> | undefined;
  compactRef: { current: boolean };
}) {
  // A scan lands wherever focus is. Focus moves only when nothing was open, and then to the heading.
  const wasLive = useRef(false);
  useEffect(() => {
    if (live && !wasLive.current) {
      const focus = landingFocus(latest.current.ui, false);
      // Someone typing, in the field or a note, keeps their place whatever is open.
      const typing = zoneOf(document.activeElement) !== 'record';
      send({ t: 'landed' });
      requestAnimationFrame(() => {
        // Left where it was, unless that control went with the record it belonged to.
        if (typing) return;
        if (focus === 'heading' || focusLost()) focusHeading();
        // Compact: the person now covers the list, and a row focused there goes with it.
        else if (compactRef.current) focusOutOfCovered('record');
      });
    }
    if (!live && wasLive.current) send({ t: 'ended' });
    wasLive.current = live;
  }, [live, latest, send, compactRef]);
  // An operator console holds a result until it is closed or the next scan replaces it: no 1.2 s timeout.
  useEffect(() => {
    machine({ type: 'prefs', prefs: { holdResults: true } });
  }, [machine]);
  // This device's own scans and undos show in the list now, not at the next poll.
  const lastScanId = last?.scanId ?? null;
  const lastKind = last?.outcome.kind ?? null;
  // biome-ignore lint/correctness/useExhaustiveDependencies: runs when the newest scan, or its kind, changes
  useEffect(() => {
    void refresh();
  }, [lastScanId, lastKind, refresh]);
}
