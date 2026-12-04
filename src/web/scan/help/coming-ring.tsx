import { useEffect, useState } from 'react';
import { serverNow } from '../api/server-clock.ts';
import './coming.css';

/** Go to device gives the requester 5:00 (D14). */
export const COMING_MS = 5 * 60_000;

/** Whole seconds left until the server's `until`, on the server's clock, ticking once a second; 0 once it passes. */
export function useCountdown(until: number, now: () => number = serverNow): number {
  const [secs, setSecs] = useState(() => secsLeft(until, now()));
  useEffect(() => {
    const tick = () => setSecs(secsLeft(until, now()));
    tick();
    const id = setInterval(tick, 1000);
    return () => clearInterval(id);
  }, [until, now]);
  return secs;
}

const secsLeft = (until: number, at: number) => Math.max(0, Math.ceil((until - at) / 1000));

/** "4:51". */
export const clock = (secs: number): string =>
  `${Math.floor(secs / 60)}:${String(secs % 60).padStart(2, '0')}`;

const R = 34;
const LEN = 2 * Math.PI * R;

/** The time left on a ring that drains over `total`; the digits are the accessible text. */
export function ComingRing({
  until,
  total = COMING_MS,
  now,
}: {
  until: number;
  total?: number;
  now?: () => number;
}) {
  const secs = useCountdown(until, now);
  const share = Math.min(1, (secs * 1000) / total);
  return (
    <div className="scan-cring" data-testid="scan-coming-ring">
      <svg viewBox="0 0 80 80" aria-hidden>
        <circle cx="40" cy="40" r={R} className="scan-cring-track" />
        <circle
          cx="40"
          cy="40"
          r={R}
          className="scan-cring-fill"
          strokeDasharray={LEN}
          strokeDashoffset={LEN * (1 - share)}
        />
      </svg>
      <span className="scan-cring-time" role="timer">
        {clock(secs)}
      </span>
    </div>
  );
}
