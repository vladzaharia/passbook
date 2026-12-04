import { useEffect, useState } from 'react';
import { DATA_REQUEST_COPY } from '@/shared/copy/privacy.ts';
import { formatSpan, formatTime } from '@/web/lib/format.ts';

/** The erasure's grace as one line ("Deletes in 12 min, at 3:42 PM"), or null once it has ended. Ticks each second. */
export function useGraceLine(
  startsAt: number | null,
  timeZone: string,
  onElapsed?: () => void,
): string | null {
  const [now, setNow] = useState(() => Date.now());
  const live = startsAt !== null && startsAt > now;
  useEffect(() => {
    if (startsAt === null) return;
    const tick = () => setNow(Date.now());
    const id = setInterval(tick, 1000);
    const wait = Math.max(0, startsAt - Date.now());
    const end = setTimeout(() => onElapsed?.(), wait + 500);
    return () => {
      clearInterval(id);
      clearTimeout(end);
    };
  }, [startsAt, onElapsed]);
  if (startsAt === null || !live) return null;
  return DATA_REQUEST_COPY.startsIn(formatSpan(startsAt - now), formatTime(startsAt, timeZone));
}
