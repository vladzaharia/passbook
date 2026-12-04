import type { ClockPort } from '../../machine/ports.ts';

export const BUILTIN_FALLBACK_MS = 10_000;

/**
 * Whether the built-in NFC reads tags (spec section 10.1): off the moment an external slot is ready, back on
 * 10 s after it drops. Pure; the caller applies `onChange` to the built-in source.
 */
export function createBuiltInFallback(deps: {
  clock: Pick<ClockPort, 'setTimeout' | 'clearTimeout'>;
  onChange: (builtInOn: boolean) => void;
}) {
  let on = true;
  let timer: unknown = null;
  const set = (next: boolean) => {
    if (next === on) return;
    on = next;
    deps.onChange(on);
  };
  const cancel = () => {
    if (timer !== null) deps.clock.clearTimeout(timer);
    timer = null;
  };
  return {
    /** `true` while an external slot is ready. */
    slotReady(ready: boolean) {
      cancel();
      if (ready) return set(false);
      if (on) return;
      timer = deps.clock.setTimeout(() => {
        timer = null;
        set(true);
      }, BUILTIN_FALLBACK_MS);
    },
    builtInOn: () => on,
    stop: cancel,
  };
}
