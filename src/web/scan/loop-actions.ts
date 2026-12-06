import type { MachineEvent } from './machine/access-events.ts';
import type { ScanState } from './machine/types.ts';
import type { ScanRuntime } from './platform/runtime.ts';
import type { PassInspection } from './result/pass-inspector.tsx';
import type { ScanPanel } from './ui/scan-overlays.tsx';

/** The screen's handlers: start the shift, open the recent list, show the queue, undo the last scan. */
export function loopActions({
  runtime,
  dispatch,
  last,
  tags,
  setShiftStart,
  setPass,
  showPanel,
}: {
  runtime: ScanRuntime;
  dispatch: (event: MachineEvent) => void;
  last: ScanState['recent'][number] | undefined;
  tags: { strip: unknown; onUndo: (() => void) | null };
  setShiftStart: (at: number) => void;
  setPass: (pass: PassInspection) => void;
  showPanel: (panel: ScanPanel) => void;
}) {
  return {
    start: () => {
      setShiftStart(Date.now());
      runtime.start();
    },
    openRecent: () => {
      const o = last?.outcome ?? null;
      setPass({ outcome: o, card: o?.card ?? null, tab: o ? 'pass' : 'recent' });
      dispatch({ type: 'overlay', open: 'recent' });
    },
    viewQueue: () => showPanel('queue'),
    undo: () => {
      if (tags.strip && tags.onUndo) tags.onUndo();
      else if (last?.scanId) dispatch({ type: 'undo', scanId: last.scanId });
    },
  };
}
