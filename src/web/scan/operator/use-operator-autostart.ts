import { useEffect } from 'react';
import type { ScanRuntime } from '../platform/runtime.ts';

/**
 * The operator view needs no Start: it starts on load. Browsers still want a user activation for
 * audio, so the first key, pointer or touch unlocks it, with no prompt. A wedge scan is keydowns.
 */
export function useOperatorAutostart(
  runtime: ScanRuntime,
  active: boolean,
  started: boolean,
): boolean {
  useEffect(() => {
    if (active && !started) runtime.startOperator();
  }, [runtime, active, started]);
  useEffect(() => {
    if (!active) return;
    const events = ['keydown', 'pointerdown', 'touchend'] as const;
    const unlock = () => {
      for (const name of events) window.removeEventListener(name, unlock, true);
      runtime.unlockAudio();
    };
    for (const name of events) window.addEventListener(name, unlock, true);
    return () => {
      for (const name of events) window.removeEventListener(name, unlock, true);
    };
  }, [runtime, active]);
  return active && started;
}
