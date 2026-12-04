import { useCallback, useEffect, useRef } from 'react';
import { KIOSK_TIMING as T } from '../timing.ts';
import type { Dispatch } from './kiosk-chrome.tsx';

/** The staff entry: hold the top-left corner, over the logo, for two seconds. It has no label and no focus. */
export function StaffHotspot({ dispatch }: { dispatch: Dispatch }) {
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const stop = useCallback(() => {
    if (timer.current !== null) clearTimeout(timer.current);
    timer.current = null;
  }, []);
  useEffect(() => stop, [stop]);
  return (
    <div
      className="kstaff-hotspot"
      aria-hidden
      data-testid="kiosk-staff-hotspot"
      onPointerDown={() => {
        stop();
        timer.current = setTimeout(() => dispatch({ type: 'open', to: 'staff' }), T.STAFF_HOLD);
      }}
      onPointerUp={stop}
      onPointerLeave={stop}
      onPointerCancel={stop}
    />
  );
}
