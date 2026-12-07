import type { WeeklyHours } from '@/passkit/types.ts';
import { defaultNfcReaderSettings } from '@/shared/contracts/nfc-reader.ts';
import type { ScanRole } from '@/shared/contracts/scan.ts';
import type { KioskDeviceSettings } from '@/shared/contracts/scan-kiosk.ts';
import type { KioskPreset } from '@/shared/contracts/scan-kiosk-admin.ts';
import { CreateScanningDeviceSchema } from '@/shared/contracts/scanning-sessions.ts';
import { freeName } from './add-device-name.ts';
import { DEFAULT_HOURS, hoursBody, hoursProblem } from './session-hours.ts';

/** The longest device name the server takes, read from its schema. */
export const KIOSK_NAME_MAX = CreateScanningDeviceSchema.shape.name.unwrap().maxLength ?? 40;
const KIOSK_SUFFIX = ' kiosk';

/** `<session> kiosk`, the session part cut so the suffix and the server's limit both hold. */
export function defaultKioskName(sessionName: string, taken: readonly string[]): string {
  const base = `${sessionName.slice(0, KIOSK_NAME_MAX - KIOSK_SUFFIX.length).trimEnd()}${KIOSK_SUFFIX}`;
  return freeName(base, taken).slice(0, KIOSK_NAME_MAX);
}

type Entries = KioskDeviceSettings['entries'];
export type FindMeKind = KioskDeviceSettings['findMeKinds'][number];
export type WalkInKey = NonNullable<KioskDeviceSettings['walkIn']>['fields'][number]['key'];
export type FieldMode = 'required' | 'optional' | 'off';
export type PresetChoice = KioskPreset['id'] | 'custom';
export type IdleReset = 30 | 45 | 60;
export type Handoff = 'qr' | 'email' | 'both';

export const WALKIN_KEYS: readonly WalkInKey[] = [
  'firstName',
  'lastName',
  'email',
  'phone',
  'company',
  'visiting',
  'news',
];

export interface KioskDraft {
  preset: PresetChoice | undefined;
  name: string;
  direction: KioskDeviceSettings['direction'];
  ownHours: boolean;
  hours: WeeklyHours | undefined;
  entries: Entries;
  findMeKinds: FindMeKind[];
  fields: Record<WalkInKey, FieldMode>;
  emailHost: boolean;
  handoff: Handoff;
  templateId: string;
  agreementIds: string[];
  ownStaffed: boolean;
  staffedHours: WeeklyHours | undefined;
  unstaffedText: string;
  idleReset: IdleReset;
  exitRole: ScanRole;
  overrideRole: ScanRole;
}

const BASE_FIELDS: Record<WalkInKey, FieldMode> = {
  firstName: 'required',
  lastName: 'required',
  email: 'required',
  phone: 'off',
  company: 'off',
  visiting: 'off',
  news: 'off',
};

export const emptyKioskDraft = (name = ''): KioskDraft => ({
  preset: undefined,
  name,
  direction: 'in',
  ownHours: false,
  hours: undefined,
  entries: { pass: true, findMe: false, code: false, walkIn: false, leaving: false },
  findMeKinds: [],
  fields: { ...BASE_FIELDS },
  emailHost: false,
  handoff: 'both',
  templateId: '',
  agreementIds: [],
  ownStaffed: false,
  staffedHours: undefined,
  unstaffedText: 'Ask someone at the desk.',
  idleReset: 45,
  exitRole: 'desk',
  overrideRole: 'door',
});

/** A preset fills the form; what the admin typed (name, walk-in pass, agreements) stays. */
export function applyPreset(
  draft: KioskDraft,
  choice: PresetChoice,
  preset: KioskPreset | undefined,
  walkInAllowed: boolean,
): KioskDraft {
  const base = emptyKioskDraft(draft.name);
  const kept = { templateId: draft.templateId, agreementIds: draft.agreementIds };
  if (!preset) return { ...base, ...kept, preset: choice };
  const s = preset.settings;
  const walkIn = walkInAllowed ? s.walkIn : null;
  const fields = { ...base.fields };
  if (walkIn) {
    for (const key of WALKIN_KEYS) fields[key] = 'off';
    for (const f of walkIn.fields) fields[f.key] = f.required ? 'required' : 'optional';
  }
  return {
    ...base,
    ...kept,
    preset: choice,
    direction: s.direction,
    entries: { ...s.entries, walkIn: walkIn !== null },
    findMeKinds: [...s.findMeKinds],
    fields,
    emailHost: walkIn?.emailHost ?? false,
    handoff: walkIn?.handoff ?? 'both',
    unstaffedText: s.help.unstaffedText,
    idleReset: ([30, 45, 60] as const).includes(s.idle.resetS as IdleReset)
      ? (s.idle.resetS as IdleReset)
      : 45,
    exitRole: s.kioskExitRole,
    overrideRole: s.kioskOverrideRole,
  };
}

export const withOwnHours = (on: boolean, hours: WeeklyHours | undefined) =>
  on ? (hours ?? DEFAULT_HOURS) : hours;

export function kioskSettings(d: KioskDraft): KioskDeviceSettings {
  const walkIn = d.entries.walkIn
    ? {
        templateId: d.templateId,
        fields: WALKIN_KEYS.filter((key) => d.fields[key] !== 'off').map((key) => ({
          key,
          required: d.fields[key] === 'required',
        })),
        agreementIds: d.agreementIds,
        emailHost: d.emailHost,
        handoff: d.handoff,
      }
    : null;
  return {
    entries: d.entries,
    findMeKinds: d.entries.findMe ? d.findMeKinds : [],
    direction: d.direction,
    hours: d.ownHours ? hoursBody(true, d.hours) : null,
    staffedHours: d.ownStaffed ? hoursBody(true, d.staffedHours) : null,
    idle: { warnS: d.idleReset - 25, resetS: d.idleReset },
    help: { unstaffedText: d.unstaffedText.trim() },
    walkIn,
    kioskExitRole: d.exitRole,
    kioskOverrideRole: d.overrideRole,
    network: { cidrs: [] },
    signatureRetentionDays: null,
    presetId: d.preset && d.preset !== 'custom' ? d.preset : null,
    nfcReader: defaultNfcReaderSettings('kiosk'),
    sound: false,
  };
}

export const KIOSK_STEPS = [
  { id: 'preset', title: 'Preset', heading: 'Choose a preset' },
  { id: 'door', title: 'Door', heading: 'Name and hours' },
  { id: 'checkin', title: 'Check-in', heading: 'How people check in' },
  { id: 'walkin', title: 'Walk-in', heading: 'New guests' },
  { id: 'screen', title: 'Screen', heading: 'Screen and help' },
  { id: 'staff', title: 'Staff', heading: 'Staff controls' },
  { id: 'review', title: 'Review', heading: 'Check and pair' },
] as const;
export type KioskStepId = (typeof KIOSK_STEPS)[number]['id'];

export function kioskErrors(d: KioskDraft, ready: boolean) {
  const on = Object.values(d.fields).filter((m) => m !== 'off').length;
  const entry = Object.values(d.entries).some(Boolean);
  return {
    preset: d.preset && ready ? undefined : { wait: 'Choose a preset.' },
    door: {
      ...(d.name.trim() ? {} : { name: 'Name the kiosk.' }),
      ...(d.name.trim().length > KIOSK_NAME_MAX
        ? { name: `Use ${KIOSK_NAME_MAX} characters or fewer.` }
        : {}),
      ...(d.ownHours && hoursProblem(true, d.hours) ? { hours: hoursProblem(true, d.hours) } : {}),
    },
    checkin: {
      ...(entry ? {} : { entries: 'Turn on one way in.' }),
      ...(d.entries.findMe && d.findMeKinds.length === 0 ? { findMeKinds: 'Pick one.' } : {}),
    },
    walkin: d.entries.walkIn
      ? {
          ...(d.templateId ? {} : { templateId: 'Choose a pass.' }),
          ...(on >= 2 ? {} : { fields: 'Keep at least two fields.' }),
        }
      : undefined,
    screen: {
      ...(d.unstaffedText.trim() ? {} : { unstaffedText: 'Add the text.' }),
      ...(d.ownStaffed && hoursProblem(true, d.staffedHours)
        ? { staffedHours: hoursProblem(true, d.staffedHours) }
        : {}),
    },
  } as Record<KioskStepId, Record<string, string> | undefined>;
}

const clean = (e: Record<string, string> | undefined) =>
  e && Object.keys(e).length ? e : undefined;
export const nonEmpty = (all: ReturnType<typeof kioskErrors>) =>
  Object.fromEntries(Object.entries(all).map(([k, v]) => [k, clean(v)])) as ReturnType<
    typeof kioskErrors
  >;
