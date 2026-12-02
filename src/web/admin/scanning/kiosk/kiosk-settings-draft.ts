import type { WeeklyHours } from '@/passkit/types.ts';
import type { KioskDeviceSettings } from '@/shared/contracts/scan-kiosk.ts';
import { DEFAULT_HOURS, hoursBody, hoursProblem, weekOf } from '../sessions/session-hours.ts';

export interface KioskSettingsDraft {
  entries: KioskDeviceSettings['entries'];
  hoursOn: boolean;
  hours: WeeklyHours | undefined;
  staffedOn: boolean;
  staffed: WeeklyHours | undefined;
  unstaffedText: string;
  warnS: number | null;
  resetS: number | null;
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
  };
}

export const kioskDirty = (a: KioskSettingsDraft, b: KioskSettingsDraft) =>
  JSON.stringify(a) !== JSON.stringify(b);

export type KioskDraftErrors = Partial<
  Record<'entries' | 'hours' | 'staffed' | 'unstaffedText' | 'warnS' | 'resetS', string>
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
  return out;
}

/** The partial `kiosk` the server takes; dated exceptions on the stored hours are kept. */
export function kioskPatch(d: KioskSettingsDraft, from: KioskDeviceSettings) {
  return {
    entries: d.entries,
    hours: hoursBody(d.hoursOn, d.hours, from.hours?.dates),
    staffedHours: hoursBody(d.staffedOn, d.staffed, from.staffedHours?.dates),
    idle: { warnS: d.warnS ?? from.idle.warnS, resetS: d.resetS ?? from.idle.resetS },
    help: { unstaffedText: d.unstaffedText },
  };
}
