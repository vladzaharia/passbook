/** The time seam for idle logic: tests pass a fake, the screen passes the real one. */
export interface IdleClock {
  setTimeout(fn: () => void, ms: number): unknown;
  clearTimeout(handle: unknown): void;
  /** Wall-clock ms: the sleep window reads it, so a test sets the hour with the clock. */
  now(): number;
}

export const realClock: IdleClock = {
  setTimeout: (fn, ms) => setTimeout(fn, ms),
  now: () => Date.now(),
  clearTimeout: (h) => clearTimeout(h as ReturnType<typeof setTimeout>),
};
