import { useEffect, useState } from 'react';
import { DRIFT_MS, driftAt } from '../kiosk/screens/use-burn-in.ts';
import { type IdleClock, realClock } from './clock.ts';

export { DRIFT_MS, driftAt };

/**
 * The idle content steps one place around a 6 px ring every five minutes so a still screen never
 * prints one spot into the panel. Off (and back at the centre) the moment `active` is false, so a
 * verdict always paints in its true place.
 */
export function useBurnIn(
  active: boolean,
  clock: IdleClock = realClock,
  everyMs: number = DRIFT_MS,
): { x: number; y: number } {
  const [n, setN] = useState(0);
  useEffect(() => {
    if (!active) return;
    let handle: unknown;
    const arm = () => {
      handle = clock.setTimeout(() => {
        setN((v) => v + 1);
        arm();
      }, everyMs);
    };
    arm();
    return () => clock.clearTimeout(handle);
  }, [active, clock, everyMs]);
  return active ? driftAt(n) : { x: 0, y: 0 };
}
