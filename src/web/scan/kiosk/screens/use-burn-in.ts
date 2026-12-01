import { useEffect, useState } from 'react';

/** The stage moves 6 px every 5 minutes so a still screen never prints one place into the panel. */
export const DRIFT_MS = 5 * 60_000;
const STEPS: ReadonlyArray<readonly [number, number]> = [
  [0, 0],
  [6, 0],
  [6, 6],
  [0, 6],
  [-6, 6],
  [-6, 0],
  [-6, -6],
  [0, -6],
  [6, -6],
];

export const driftAt = (n: number): { x: number; y: number } => {
  const [x, y] = STEPS[((n % STEPS.length) + STEPS.length) % STEPS.length] ?? [0, 0];
  return { x, y };
};

export function useBurnIn(): { x: number; y: number } {
  const [n, setN] = useState(0);
  useEffect(() => {
    const t = setInterval(() => setN((v) => v + 1), DRIFT_MS);
    return () => clearInterval(t);
  }, []);
  return driftAt(n);
}
