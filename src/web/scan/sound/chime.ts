import { SCAN_HELP_RERING_MS } from '../../../shared/contracts/scan-help.ts';
import type { Note } from './tones.ts';

/** Two rising bells: a request is waiting (SDA §11). Distinct from every verdict tone. */
export const CHIME: readonly Note[] = [
  ['sine', 988, 0, 0, 140, 0.5],
  ['sine', 1319, 0, 150, 220, 0.5],
];

/** Android's two short pulses; iOS Safari has no vibration API. */
export const RING_VIBRATION = [30, 60, 30] as const;

export type RingMode = 'ring' | 'badge' | 'off';

export interface RingDeps {
  chime(): void;
  vibrate?(pattern: readonly number[]): void;
  setTimeout(fn: () => void, ms: number): unknown;
  clearTimeout(handle: unknown): void;
}

/**
 * A ring at 0, 45 and 90 s from the raise, then silence. A request someone else claimed, or that
 * ended, stops its own ring. The clock a re-ring counts from is the request's raise, not the
 * moment this device first heard it, so a late doorbell still rings only what is left.
 */
export function createRingCadence(deps: RingDeps, mode: () => RingMode) {
  const timers = new Map<string, unknown[]>();
  const sound = () => {
    if (mode() !== 'ring') return;
    deps.chime();
    deps.vibrate?.(RING_VIBRATION);
  };
  const stop = (id: string) => {
    for (const t of timers.get(id) ?? []) deps.clearTimeout(t);
    timers.delete(id);
  };
  return {
    /** `age` is how long ago the request was raised, in ms. */
    start(id: string, age = 0) {
      stop(id);
      sound();
      timers.set(
        id,
        SCAN_HELP_RERING_MS.filter((at) => at > age).map((at) => deps.setTimeout(sound, at - age)),
      );
    },
    stop,
    stopAll() {
      for (const id of [...timers.keys()]) stop(id);
    },
  };
}
