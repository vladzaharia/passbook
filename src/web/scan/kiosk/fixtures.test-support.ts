import { defaultNfcReaderSettings } from '../../../shared/contracts/nfc-reader.ts';
import type { KioskConfig, KioskView } from '../../../shared/contracts/scan-kiosk.ts';
import type { ProfilePreflightResult } from '../../../shared/contracts/scan-profile-checks.ts';
import { initialState } from './reduce.ts';
import { reduce } from './reduce-flow.ts';
import type { KioskEffect, KioskEvent, KioskState } from './types.ts';

export const CONFIG: KioskConfig = {
  name: 'Kiosk 1',
  mode: 'live',
  timeZone: 'America/Los_Angeles',
  configEpoch: 1,
  entries: { pass: true, findMe: true, code: true, walkIn: true, leaving: true },
  findMeKinds: ['name_phone', 'email'],
  direction: 'in',
  hours: null,
  staffedHours: null,
  idle: { warnS: 20, resetS: 30 },
  help: { unstaffedText: 'Please see the desk.' },
  walkIn: null,
  hostPicker: true,
  helpConnected: true,
  nfcReader: defaultNfcReaderSettings('kiosk'),
  sound: false,
  readerEpoch: 0,
};

export const TERMS = {
  agreementId: 'ag-terms',
  versionId: 'v-terms',
  kind: 'agreement',
  title: 'Visitor terms',
  body: 'Keep to the marked paths.\nWear your badge.',
  minors: 'none',
} as const;
export const WAIVER = {
  agreementId: 'ag-waiver',
  versionId: 'v-waiver',
  kind: 'waiver',
  title: 'Liability waiver',
  body: 'I accept the risks of the visit.',
  minors: 'guardian',
} as const;

/** A kiosk that offers New here: phone and company, a visiting host, one agreement and one waiver. */
export const WALKIN_CONFIG: KioskConfig = {
  ...CONFIG,
  walkIn: {
    fields: [
      { key: 'firstName', required: true },
      { key: 'lastName', required: true },
      { key: 'email', required: true },
      { key: 'phone', required: false },
      { key: 'visiting', required: false },
      { key: 'news', required: false },
    ],
    handoff: 'qr',
    agreements: [TERMS, WAIVER],
  },
};

export const T0 = 1_000_000;

export const fresh = (config: KioskConfig = CONFIG): KioskState => initialState(config, T0);

type Distribute<E> = E extends unknown ? Omit<E, 'now'> : never;

/** Runs events through the reducer at `now`, returning the final state and every effect. */
export function run(
  state: KioskState,
  events: Array<[number, Distribute<KioskEvent>]>,
): { state: KioskState; effects: KioskEffect[] } {
  const effects: KioskEffect[] = [];
  let s = state;
  for (const [now, e] of events) {
    const step = reduce(s, { ...e, now } as KioskEvent);
    s = step.state;
    effects.push(...step.effects);
  }
  return { state: s, effects };
}

export const welcome: KioskView = { screen: 'welcome', greet: 'Ada' };
export const seeDesk: KioskView = { screen: 'see_desk' };

const PASS_COLORS = [
  ['#0f766e', '#ffffff', '#cdeee9'],
  ['#f59e0b', '#1a1204', '#4a3208'],
  ['#4338ca', '#ffffff', '#d9d6ff'],
  ['#be123c', '#ffffff', '#ffd9e2'],
  ['#0369a1', '#ffffff', '#d3ecfb'],
] as const;
const PASS_NAMES = ['Member', 'Day pass', 'Class pack', 'Guest', 'Trainer'];

/** A door that takes five pass types and two more, over a phone, a card and paper. */
export const SCREEN_INFO: NonNullable<KioskConfig['screen']> = {
  rev: '0123456789abcdef',
  media: ['wallet', 'tag', 'print'],
  passes: PASS_NAMES.map((name, i) => {
    const [bg, fg, label] = PASS_COLORS[i] as readonly [string, string, string];
    return {
      key: `${i}`.padStart(16, 'a'),
      name,
      style: 'generic' as const,
      colors: { bg, fg, label },
      art: { logo: null, strip: null, background: null, icon: null, logoText: 'Rain City Fit' },
    };
  }),
  more: 2,
  ways: ['camera', 'nfc'],
  marks: [],
  liveCodeMark: false,
};
export const SCREEN_CAMERA_ONLY: NonNullable<KioskConfig['screen']> = {
  ...SCREEN_INFO,
  media: ['wallet', 'print'],
  passes: SCREEN_INFO.passes.slice(0, 2),
  more: 0,
  ways: ['camera'],
};
export const SCREEN_EMPTY: NonNullable<KioskConfig['screen']> = {
  ...SCREEN_INFO,
  media: [],
  passes: [],
  more: 0,
  ways: [],
};

export const privateReview: Extract<ProfilePreflightResult, { step: 'review' }> = {
  step: 'review',
  request: {
    attemptId: 'attempt',
    termsDigest: 'A'.repeat(43),
    recipient: 'Arc',
    audience: 'Front desk',
    required: true,
    purpose: 'day_pass_eligibility',
    askAt: 'first_scan',
    outputs: ['full_name'],
    use: 'once',
    history: 'none',
    updates: 'reauthorize',
    durationSeconds: 120,
    retention: 'Until checkout',
    expiresAt: T0 + 60000,
  },
};
