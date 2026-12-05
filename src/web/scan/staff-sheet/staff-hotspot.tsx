import { useCallback, useEffect, useRef } from 'react';
import { STAFF_HOLD_MS } from './idle.ts';
import './staff-hotspot.css';

/** The staff entry: hold the top-left corner, over the logo, for two seconds. It has no label and no focus. */
export function StaffHotspot({
  onOpen,
  holdMs = STAFF_HOLD_MS,
  testId = 'kiosk-staff-hotspot',
}: {
  onOpen: () => void;
  holdMs?: number;
  testId?: string;
}) {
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
      data-testid={testId}
      onPointerDown={() => {
        stop();
        timer.current = setTimeout(onOpen, holdMs);
      }}
      onPointerUp={stop}
      onPointerLeave={stop}
      onPointerCancel={stop}
    />
  );
}
