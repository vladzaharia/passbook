import type { MachineEvent } from './machine/access-events.ts';
import type { Recent } from './machine/types.ts';
import type { PassInspection } from './result/pass-inspector.tsx';

/** Recent opens the newest scan's pass (or the list); Undo goes to the tag flow's, else the machine. */
export function stripActions({
  last,
  tag,
  dispatch,
  setPass,
}: {
  last: Recent | undefined;
  tag: { strip: unknown; onUndo?: (() => void) | null | undefined };
  dispatch: (event: MachineEvent) => void;
  setPass: (pass: PassInspection | null) => void;
}) {
  return {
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
