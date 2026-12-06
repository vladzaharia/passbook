import { useEffect, useRef } from 'react';
import { STAFF_SHEET_IDLE_MS } from './idle.ts';

const TOUCHES = ['pointerdown', 'pointermove', 'keydown', 'touchstart', 'wheel'] as const;

/** Calls `onClose` once the sheet has gone `ms` without a touch or key. Any touch anywhere restarts the wait; while `paused` there is no wait, and it starts again when it ends. */
export function useIdleClose(
  onClose: () => void,
  ms: number = STAFF_SHEET_IDLE_MS,
  paused = false,
) {
  const close = useRef(onClose);
  close.current = onClose;
  useEffect(() => {
    if (paused) return;
    let timer: ReturnType<typeof setTimeout>;
    const arm = () => {
      clearTimeout(timer);
      timer = setTimeout(() => close.current(), ms);
    };
    arm();
    for (const t of TOUCHES) document.addEventListener(t, arm, { passive: true });
    return () => {
      clearTimeout(timer);
      for (const t of TOUCHES) document.removeEventListener(t, arm);
    };
  }, [ms, paused]);
}
