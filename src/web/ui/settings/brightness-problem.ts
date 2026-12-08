import {
  BRIGHTNESS_ERRORS,
  BRIGHTNESS_MIN_PCT,
  MAX_SLEEP_WINDOWS,
} from '@/shared/contracts/screen-brightness.ts';
import type { BrightnessDraft } from './brightness-editor.tsx';

const pctOk = (n: number | null) =>
  n !== null && Number.isInteger(n) && n >= BRIGHTNESS_MIN_PCT && n <= 100;

export function brightnessProblem(b: BrightnessDraft): string | undefined {
  if (![b.ready, b.idle, b.fixed].every(pctOk)) return `Levels run ${BRIGHTNESS_MIN_PCT} to 100.`;
  if (b.idle !== null && b.ready !== null && b.idle > b.ready)
    return BRIGHTNESS_ERRORS.idleAboveReady;
  if (b.idleAfterMin === null || b.idleAfterMin < 1 || b.idleAfterMin > 120)
    return 'Between 1 and 120 min.';
  if (b.sleep.length > MAX_SLEEP_WINDOWS) return `At most ${MAX_SLEEP_WINDOWS} windows.`;
  for (const w of b.sleep) {
    if (w.days.length === 0) return 'Pick a day for each window.';
    if (!w.from || !w.to) return 'Set a start and end time.';
    if (w.from === w.to) return BRIGHTNESS_ERRORS.sleepSameTime;
  }
  return undefined;
}
