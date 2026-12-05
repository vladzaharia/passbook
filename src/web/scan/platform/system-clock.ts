import type { ClockPort } from '../machine/ports.ts';

/** The browser's clock, for the scan runtime and the kiosk core. */
export const systemClock: ClockPort = {
  now: Date.now,
  setTimeout: (fn, ms) => setTimeout(fn, ms),
  clearTimeout: (h) => clearTimeout(h as ReturnType<typeof setTimeout>),
};
