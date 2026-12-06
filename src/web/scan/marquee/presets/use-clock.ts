import { useEffect, useRef, useState } from 'react';
import { resolveOrgTimeZone } from '../../../../shared/time-zone.ts';

const MINUTE = 60_000;

/** The time of day in the org zone, for example "7:15 PM"; never UTC unless the org says so. */
export function formatClock(date: Date, timeZone?: string | null): string {
  return new Intl.DateTimeFormat('en-US', {
    hour: 'numeric',
    minute: '2-digit',
    timeZone: resolveOrgTimeZone(timeZone),
  }).format(date);
}

/** The clock text, refreshed on each minute boundary and cleaned up on unmount. */
export function useClock(now: () => Date = () => new Date(), timeZone?: string | null): string {
  const clock = useRef(now);
  clock.current = now;
  const [text, setText] = useState(() => formatClock(now(), timeZone));
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout>;
    const tick = () => {
      const at = clock.current();
      setText(formatClock(at, timeZone));
      timer = setTimeout(tick, MINUTE - (at.getTime() % MINUTE));
    };
    tick();
    return () => clearTimeout(timer);
  }, [timeZone]);
  return text;
}
