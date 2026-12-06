/** Phase thresholds of the Checking pass indicator, in ms from `since`. Mirrors checking-tokens.css. */
export const CHECKING_QUIET_MS = 120;
export const CHECKING_LABEL_MS = 300;
export const CHECKING_LONG_MS = 1500;
export const CHECKING_OFFLINE_MS = 5000;
/** The hand-off: the ghost outline grows from the ticket to the result. Mirrors `--chk-hand`. */
export const CHECKING_HANDOFF_MS = 120;

export type CheckingPhase = 'quiet' | 'checking' | 'long' | 'offline';

export function checkingPhase(elapsed: number, offline: boolean): CheckingPhase {
  if (offline || elapsed >= CHECKING_OFFLINE_MS) return 'offline';
  if (elapsed >= CHECKING_LONG_MS) return 'long';
  if (elapsed >= CHECKING_QUIET_MS) return 'checking';
  return 'quiet';
}

/** The next moment (ms from `since`) at which the phase or the label changes, or null when none remains. */
export function nextCheckingEdge(elapsed: number, labelDelay: number): number | null {
  const edges = [CHECKING_QUIET_MS, labelDelay, CHECKING_LONG_MS, CHECKING_OFFLINE_MS];
  const next = edges.filter((e) => e > elapsed).sort((a, b) => a - b)[0];
  return next === undefined ? null : next;
}
