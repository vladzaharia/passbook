import { useEffect, useState } from 'react';
import { DEFAULT_TIME_ZONE } from '../../shared/time-zone.ts';
import { formatAgo, formatDateTimeIn, formatZoneAbbr } from '../lib/format.ts';

/**
 * Re-renders every `ms` so relative times and countdowns stay true while a tab is open. While
 * `active` is false it stops ticking and keeps its last reading.
 */
export function useNow(ms = 30_000, active = true): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!active) return;
    setNow(Date.now());
    const t = setInterval(() => setNow(Date.now()), ms);
    return () => clearInterval(t);
  }, [ms, active]);
  return now;
}

/** "3 minutes ago", with the exact time and zone on hover, in `zone` (the org default when none). */
export function RelTime({
  at,
  now,
  zone = DEFAULT_TIME_ZONE,
}: {
  at: number;
  now: number;
  zone?: string;
}) {
  return (
    <time
      dateTime={new Date(at).toISOString()}
      title={`${formatDateTimeIn(at, zone)} ${formatZoneAbbr(at, zone)}`}
    >
      {formatAgo(at, now)}
    </time>
  );
}
