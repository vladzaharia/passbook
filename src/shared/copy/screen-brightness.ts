import { BRIGHTNESS_ERRORS, type BrightnessMode } from '../contracts/screen-brightness.ts';
import type { BrightnessState } from '../screen-brightness.ts';

/** Console labels for the screen brightness settings (`contracts/screen-brightness.ts`). Short and plain. */
export const BRIGHTNESS_COPY = {
  section: 'Brightness',
  mode: 'Mode',
  modes: { auto: 'Auto', fixed: 'Fixed', system: 'Device setting' } satisfies Record<
    BrightnessMode,
    string
  >,
  ready: 'Ready',
  idle: 'Idle',
  fixed: 'Level',
  idleAfter: 'Idle after',
  idleAfterUnit: 'min',
  sleep: 'Sleep hours',
  sleepAdd: 'Add hours',
  sleepFrom: 'From',
  sleepTo: 'To',
  sleepDays: 'Days',
  days: { 1: 'Mon', 2: 'Tue', 3: 'Wed', 4: 'Thu', 5: 'Fri', 6: 'Sat', 7: 'Sun' },
  removeWindow: 'Remove window',
  errors: BRIGHTNESS_ERRORS,
} as const;

/** Where each automatic state sits, for a summary line. A verdict is always full in Auto. */
export const BRIGHTNESS_STATE_LABELS: Record<BrightnessState, string> = {
  verdict: 'Result',
  active: 'In use',
  offline: 'Offline',
  ready: 'Ready',
  idle: 'Idle',
  paused: 'Paused',
  sleep: 'Sleep',
};
