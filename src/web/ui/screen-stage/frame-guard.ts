import {
  FRAME_P90_MS,
  FRAME_WINDOW,
  SLOW_WINDOWS,
  STALL_MS,
  STALL_SPAN_MS,
  STALLS,
} from './budget.ts';
import type { LiveLevel, ScreenSurface } from './types.ts';

type StoreLike = Pick<Storage, 'getItem' | 'setItem'>;
type GuardLevel = LiveLevel | 'off';

/** A new build or a settings change retries a device that stepped down. */
export function guardKey(build: string, revision: string | number): string {
  return `screen-stage:${build}:${revision}`;
}

/** The level this device stepped down to under `key`, if it did. */
export function readCap(storage: StoreLike | null | undefined, key: string): GuardLevel | null {
  try {
    const v = storage?.getItem(key) ?? null;
    return v === 'idle' || v === 'off' ? v : null;
  } catch (err) {
    // biome-ignore lint/suspicious/noConsole: the web has no client log; this is the stable code
    console.error('screen_stage.store_failed', { message: String(err) });
    return null;
  }
}

export interface FrameGuardOptions {
  surface: ScreenSurface;
  level: GuardLevel;
  key: string;
  storage?: StoreLike | null;
  /** Called with the next level: lively steps to idle, idle to off (stills). */
  onLevel: (level: GuardLevel) => void;
}

export interface FrameGuard {
  /** One animation frame's timestamp. */
  sample(ts: number): void;
  /** Forget the last frame, after a pause or while hidden. */
  reset(): void;
  level(): GuardLevel;
}

const bucket = (ms: number) => `${Math.min(200, Math.ceil(ms / 10) * 10)}`;

/** Steps the level down on a slow screen, and remembers it for this build and settings revision. */
export function createFrameGuard(o: FrameGuardOptions): FrameGuard {
  let level: GuardLevel = o.level;
  let last: number | null = null;
  let deltas: number[] = [];
  let slow = 0;
  let stalls: number[] = [];

  const step = (p90: number) => {
    level = level === 'lively' ? 'idle' : 'off';
    deltas = [];
    slow = 0;
    stalls = [];
    try {
      o.storage?.setItem(o.key, level);
    } catch (err) {
      // biome-ignore lint/suspicious/noConsole: the web has no client log; this is the stable code
      console.error('screen_stage.store_failed', { message: String(err) });
    }
    // biome-ignore lint/suspicious/noConsole: the web has no client log; this is the stable code
    console.warn('screen_stage.downgraded', { surface: o.surface, p90Bucket: bucket(p90) });
    o.onLevel(level);
  };

  return {
    sample(ts) {
      if (level === 'off') return;
      if (last === null) {
        last = ts;
        return;
      }
      const d = ts - last;
      last = ts;
      if (d > STALL_MS) {
        stalls = stalls.filter((t) => ts - t < STALL_SPAN_MS);
        stalls.push(ts);
        if (stalls.length >= STALLS) return step(d);
      }
      deltas.push(d);
      if (deltas.length < FRAME_WINDOW) return;
      const sorted = deltas.sort((a, b) => a - b);
      const p90 = sorted[Math.floor(0.9 * (sorted.length - 1))] ?? 0;
      deltas = [];
      slow = p90 > FRAME_P90_MS ? slow + 1 : 0;
      if (slow >= SLOW_WINDOWS) step(p90);
    },
    reset() {
      last = null;
    },
    level: () => level,
  };
}
