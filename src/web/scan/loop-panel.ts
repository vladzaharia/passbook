import { useState } from 'react';
import type { MachineEvent } from './machine/access-events.ts';
import type { ScanPanel } from './ui/scan-overlays.tsx';

/** The shift/settings panel the loop shows, mirrored into the machine's overlay. */
export function useLoopPanel(dispatch: (a: MachineEvent) => void) {
  const [panel, setPanel] = useState<ScanPanel>(null);
  const showPanel = (value: ScanPanel) => {
    setPanel(value);
    dispatch({
      type: 'overlay',
      open: value === 'tips' ? 'settings' : value === 'end' || value === 'queue' ? 'shift' : value,
    });
  };
  return { panel, setPanel, showPanel };
}
