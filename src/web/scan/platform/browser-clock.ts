/** The page's own clock and timers, read when the runtime starts (fake timers installed before then apply). */
export const browserClock = () => ({
  now: Date.now,
  setTimeout: (fn: () => void, ms: number) => setTimeout(fn, ms),
  clearTimeout: (h: unknown) => clearTimeout(h as ReturnType<typeof setTimeout>),
});
