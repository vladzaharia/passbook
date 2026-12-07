import type { WeeklyHours } from '@/passkit/types.ts';
import type { KioskDeviceSettings } from '@/shared/contracts/scan-kiosk.ts';
import {
  BRIGHTNESS_DEFAULTS,
  BRIGHTNESS_ERRORS,
  BRIGHTNESS_MIN_PCT,
  type BrightnessMode,
  MAX_SLEEP_WINDOWS,
  type SleepWindow,
} from '@/shared/contracts/screen-brightness.ts';
import { DEFAULT_HOURS, hoursBody, hoursProblem, weekOf } from '../sessions/session-hours.ts';

export interface BrightnessDraft {
  mode: BrightnessMode;
  ready: number | null;
  idle: number | null;
  fixed: number | null;
  idleAfterMin: number | null;
  sleep: SleepWindow[];
}

export interface KioskSettingsDraft {
  entries: KioskDeviceSettings['entries'];
  hoursOn: boolean;
  hours: WeeklyHours | undefined;
  staffedOn: boolean;
  staffed: WeeklyHours | undefined;
  unstaffedText: string;
  warnS: number | null;
  resetS: number | null;
  sound: boolean;
  brightness: BrightnessDraft;
}

export function kioskDraft(s: KioskDeviceSettings): KioskSettingsDraft {
  return {
    entries: { ...s.entries },
    hoursOn: s.hours !== null,
    hours: s.hours ? weekOf(s.hours) : DEFAULT_HOURS,
    staffedOn: s.staffedHours !== null,
    staffed: s.staffedHours ? weekOf(s.staffedHours) : DEFAULT_HOURS,
    unstaffedText: s.help.unstaffedText,
    warnS: s.idle.warnS,
    resetS: s.idle.resetS,
    sound: s.sound,
    brightness: {
      mode: s.brightness?.mode ?? BRIGHTNESS_DEFAULTS.mode,
      ready: s.brightness?.ready ?? BRIGHTNESS_DEFAULTS.ready,
      idle: s.brightness?.idle ?? BRIGHTNESS_DEFAULTS.idle,
      fixed: s.brightness?.fixed ?? BRIGHTNESS_DEFAULTS.fixed,
      idleAfterMin: s.brightness?.idleAfterMin ?? BRIGHTNESS_DEFAULTS.idleAfterMin,
      sleep: (s.brightness?.sleep ?? []).map((w) => ({ ...w, days: [...w.days] })),
    },
  };
}

export const kioskDirty = (a: KioskSettingsDraft, b: KioskSettingsDraft) =>
  JSON.stringify(a) !== JSON.stringify(b);

export type KioskDraftErrors = Partial<
  Record<
    'entries' | 'hours' | 'staffed' | 'unstaffedText' | 'warnS' | 'resetS' | 'brightness',
    string
  >
>;

export function kioskProblems(d: KioskSettingsDraft): KioskDraftErrors {
  const out: KioskDraftErrors = {};
  if (!Object.values(d.entries).some(Boolean)) out.entries = 'Turn on at least one way in.';
  const hours = hoursProblem(d.hoursOn, d.hours);
  if (hours) out.hours = hours;
  const staffed = hoursProblem(d.staffedOn, d.staffed);
  if (staffed) out.staffed = staffed;
  if (d.unstaffedText.length > 80) out.unstaffedText = 'Use 80 characters or fewer.';
  if (d.warnS === null || d.warnS < 5 || d.warnS > 120) out.warnS = 'Between 5 and 120 s.';
  if (d.resetS === null || d.resetS < 15 || d.resetS > 300) out.resetS = 'Between 15 and 300 s.';
  else if (d.warnS !== null && d.warnS >= d.resetS) out.resetS = 'Later than the warning.';
  const brightness = brightnessProblem(d.brightness);
  if (brightness) out.brightness = brightness;
  return out;
}

const pctOk = (n: number | null) =>
  n !== null && Number.isInteger(n) && n >= BRIGHTNESS_MIN_PCT && n <= 100;

function brightnessProblem(b: BrightnessDraft): string | undefined {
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

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

/**
 * The partial `kiosk` the server takes: only the top-level keys the user changed from `base`
 * (the draft the dialog opened with), so a stale form never overwrites another admin's edit of a
 * field it did not touch. Dated exceptions on the stored hours are kept.
 */
export function kioskPatch(
  d: KioskSettingsDraft,
  base: KioskSettingsDraft,
  from: KioskDeviceSettings,
) {
  const out: {
    entries?: KioskDeviceSettings['entries'];
    hours?: ReturnType<typeof hoursBody>;
    staffedHours?: ReturnType<typeof hoursBody>;
    idle?: { warnS: number; resetS: number };
    help?: { unstaffedText: string };
    sound?: boolean;
    brightness?: {
      mode: BrightnessMode;
      ready: number;
      idle: number;
      fixed: number;
      idleAfterMin: number;
      sleep: SleepWindow[];
    };
  } = {};
  if (!same(d.entries, base.entries)) out.entries = d.entries;
  if (d.hoursOn !== base.hoursOn || (d.hoursOn && !same(d.hours, base.hours)))
    out.hours = hoursBody(d.hoursOn, d.hours, from.hours?.dates);
  if (d.staffedOn !== base.staffedOn || (d.staffedOn && !same(d.staffed, base.staffed)))
    out.staffedHours = hoursBody(d.staffedOn, d.staffed, from.staffedHours?.dates);
  if (d.warnS !== base.warnS || d.resetS !== base.resetS)
    out.idle = { warnS: d.warnS ?? from.idle.warnS, resetS: d.resetS ?? from.idle.resetS };
  if (d.unstaffedText !== base.unstaffedText) out.help = { unstaffedText: d.unstaffedText };
  if (d.sound !== base.sound) out.sound = d.sound;
  if (!same(d.brightness, base.brightness)) {
    const b = d.brightness;
    out.brightness = {
      mode: b.mode,
      ready: b.ready ?? BRIGHTNESS_DEFAULTS.ready,
      idle: b.idle ?? BRIGHTNESS_DEFAULTS.idle,
      fixed: b.fixed ?? BRIGHTNESS_DEFAULTS.fixed,
      idleAfterMin: b.idleAfterMin ?? BRIGHTNESS_DEFAULTS.idleAfterMin,
      sleep: b.sleep,
    };
  }
  return out;
}
