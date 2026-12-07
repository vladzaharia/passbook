import type { MachineEvent } from './machine/access-events.ts';
import type { Recent } from './machine/types.ts';
import type { ScanRuntime } from './platform/runtime.ts';
import type { PassInspection } from './result/pass-inspector.tsx';
import type { ScanPanel } from './ui/scan-overlays.tsx';

/** Start the shift and show the queue; Recent opens the newest scan's pass (or the list); Undo goes to the tag flow's, else the machine. */
export function stripActions({
  last,
  tag,
  dispatch,
  setPass,
  runtime,
  setShiftStart,
  showPanel,
}: {
  last: Recent | undefined;
  tag: { strip: unknown; onUndo?: (() => void) | null | undefined };
  dispatch: (event: MachineEvent) => void;
  setPass: (pass: PassInspection | null) => void;
  runtime: ScanRuntime;
  setShiftStart: (at: number) => void;
  showPanel: (panel: ScanPanel) => void;
}) {
  return {
    start: () => {
      setShiftStart(Date.now());
      runtime.start();
    },
    viewQueue: () => showPanel('queue'),
    openRecent: () => {
      const o = last?.outcome ?? null;
      setPass({ outcome: o, card: o?.card ?? null, tab: o ? 'pass' : 'recent' });
      dispatch({ type: 'overlay', open: 'recent' });
    },
    undo: () => {
      if (tag.strip && tag.onUndo) tag.onUndo();
      else if (last?.scanId) dispatch({ type: 'undo', scanId: last.scanId });
    },
  };
}
