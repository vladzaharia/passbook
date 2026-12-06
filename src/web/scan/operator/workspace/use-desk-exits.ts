import { useEffect, useRef } from 'react';
import { useDeskSignal } from '../../practice-ui/desk-signal.tsx';

/** Tells a Desk practice run when a record opens or the Who's in list comes up. Edges only; nothing on mount. */
export function useDeskExits({ recordOpen, view }: { recordOpen: boolean; view: string }): void {
  const signal = useDeskSignal();
  const was = useRef({ recordOpen, view });
  useEffect(() => {
    const before = was.current;
    was.current = { recordOpen, view };
    if (recordOpen && !before.recordOpen) signal.emit('record_open');
    if (view === 'inside' && before.view !== 'inside') signal.emit('panel_open', 'open_whos_in');
  }, [recordOpen, view, signal]);
}
