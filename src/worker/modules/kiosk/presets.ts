import { defaultNfcReaderSettings } from '../../../shared/contracts/nfc-reader.ts';
import type { KioskDeviceSettings } from '../../../shared/contracts/scan-kiosk.ts';
import type { KioskPreset } from '../../../shared/contracts/scan-kiosk-admin.ts';

type Entries = KioskDeviceSettings['entries'];
type Kinds = KioskDeviceSettings['findMeKinds'];
type WalkIn = KioskPreset['settings']['walkIn'];

const walkIn = (
  fields: [string, boolean][],
  handoff: 'qr' | 'email' | 'both',
  emailHost: boolean,
): WalkIn => ({
  fields: fields.map(([key, required]) => ({ key, required })) as NonNullable<WalkIn>['fields'],
  emailHost,
  handoff,
});

function preset(
  id: KioskPreset['id'],
  label: string,
  entries: Partial<Entries>,
  findMeKinds: Kinds,
  options: {
    direction?: KioskDeviceSettings['direction'];
    walkIn?: WalkIn;
    unstaffedText?: string;
  } = {},
): KioskPreset {
  return {
    id,
    label,
    settings: {
      entries: { pass: true, findMe: true, code: false, walkIn: false, leaving: false, ...entries },
      findMeKinds,
      direction: options.direction ?? 'in',
      hours: null,
      staffedHours: null,
      idle: { warnS: 20, resetS: 45 },
      help: { unstaffedText: options.unstaffedText ?? 'Ask someone at the desk.' },
      walkIn: options.walkIn ?? null,
      kioskExitRole: 'desk',
      kioskOverrideRole: 'door',
      network: { cidrs: [] },
      signatureRetentionDays: null,
      nfcReader: defaultNfcReaderSettings('kiosk'),
      sound: false,
    },
  };
}

const NAME_EMAIL: [string, boolean][] = [
  ['firstName', true],
  ['lastName', true],
  ['email', true],
];

/** The nine starting points of the kiosk wizard, in the order it lists them. */
export const KIOSK_PRESETS: readonly KioskPreset[] = [
  preset('gym_front_door', 'Gym front door', { leaving: true }, ['member', 'name_phone'], {
    direction: 'both',
  }),
  preset('office_lobby', 'Office lobby', { code: true, walkIn: true }, ['email'], {
    walkIn: walkIn([...NAME_EMAIL, ['company', false], ['visiting', true]], 'both', true),
  }),
  preset('event_entry', 'Event entry', { code: true }, ['email', 'name_phone']),
  preset('museum', 'Museum', {}, ['email'], { unstaffedText: 'Ask at the ticket desk.' }),
  preset('coworking', 'Coworking', { code: true, walkIn: true, leaving: true }, ['member'], {
    direction: 'both',
    walkIn: walkIn([...NAME_EMAIL, ['visiting', false]], 'email', true),
  }),
  preset('clinic', 'Clinic', { walkIn: true }, ['name_phone'], {
    walkIn: walkIn([...NAME_EMAIL, ['phone', true]], 'qr', false),
    unstaffedText: 'Please see the front desk.',
  }),
  preset('club', 'Club', { code: true }, ['name_phone', 'email']),
  preset('campus', 'Campus', { walkIn: true, leaving: true }, ['member', 'email'], {
    direction: 'both',
    walkIn: walkIn([...NAME_EMAIL, ['visiting', true]], 'both', true),
  }),
  preset('box_office', 'Box office', { code: true }, ['email', 'name_phone'], {
    unstaffedText: 'Ask at the box office.',
  }),
];
