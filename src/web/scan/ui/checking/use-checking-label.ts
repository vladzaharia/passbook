import { useEffect, useState } from 'react';
import { SCAN_CHECKING_COPY } from '../../../../shared/copy/scan-checking.ts';
import {
  CHECKING_LABEL_MS,
  type CheckingPhase,
  checkingPhase,
  nextCheckingEdge,
} from './checking-timing.ts';

type CheckingSurface = keyof typeof SCAN_CHECKING_COPY.offline;

export function usePrefersReducedMotion(): boolean {
  const query = '(prefers-reduced-motion: reduce)';
  const [reduced, setReduced] = useState(
    () => typeof matchMedia === 'function' && matchMedia(query).matches,
  );
  useEffect(() => {
    if (typeof matchMedia !== 'function') return;
    const mq = matchMedia(query);
    setReduced(mq.matches);
    const on = (e: MediaQueryListEvent) => setReduced(e.matches);
    mq.addEventListener?.('change', on);
    return () => mq.removeEventListener?.('change', on);
  }, []);
  return reduced;
}

/** Re-renders at each threshold of the check; `now` is injectable for tests. */
function useElapsed(since: number, now: () => number, labelDelay: number): number {
  const [, tick] = useState(0);
  const elapsed = Math.max(0, now() - since);
  const edge = nextCheckingEdge(elapsed, labelDelay);
  useEffect(() => {
    if (edge === null) return;
    const id = setTimeout(() => tick((n) => n + 1), Math.max(0, edge - (now() - since)));
    return () => clearTimeout(id);
  }, [edge, since, now]);
  return elapsed;
}

/** The phase and the words of a check in progress; `labelShown` is false until the label is due. */
export function useCheckingLabel(
  since: number,
  offline: boolean,
  surface: CheckingSurface,
  labelDelay: number = CHECKING_LABEL_MS,
  now: () => number = Date.now,
): { phase: CheckingPhase; label: string; labelShown: boolean } {
  const delay = usePrefersReducedMotion() ? 0 : labelDelay;
  const elapsed = useElapsed(since, now, delay);
  const phase = checkingPhase(elapsed, offline);
  const labelShown = phase !== 'quiet' && (phase !== 'checking' || elapsed >= delay);
  const label =
    phase === 'offline'
      ? SCAN_CHECKING_COPY.offline[surface]
      : phase === 'long'
        ? SCAN_CHECKING_COPY.long
        : SCAN_CHECKING_COPY.checking;
  return { phase, label, labelShown };
}
