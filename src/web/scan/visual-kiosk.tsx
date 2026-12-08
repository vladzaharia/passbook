import { defaultNfcReaderSettings } from '../../shared/contracts/nfc-reader.ts';
import type { KioskView } from '../../shared/contracts/scan-kiosk.ts';
import {
  CONFIG,
  fresh,
  SCREEN_CAMERA_ONLY,
  SCREEN_EMPTY,
  SCREEN_INFO,
  T0,
  WALKIN_CONFIG,
} from './kiosk/fixtures.test-support.ts';
import { emptyDraft } from './kiosk/reduce-walkin.ts';
import { KioskStage } from './kiosk/screens/kiosk-stage.tsx';
import type { KioskState } from './kiosk/types.ts';

const view = (v: KioskView): KioskState => ({
  ...fresh(),
  screen: { s: 'view', view: v, since: T0, picked: [], via: 'pass' },
});

const SPAN = ['06:00-22:00'];
const OPEN_DAILY = { mon: SPAN, tue: SPAN, wed: SPAN, thu: SPAN, fri: SPAN, sat: SPAN, sun: SPAN };
const HOUR = 3_600_000;

/** Web NFC exists only on Android Chrome: stand one in so the tap title and chip show. */
function standInNfc() {
  const g = globalThis as { NDEFReader?: unknown };
  g.NDEFReader ??= class {
    onreading = null;
    onreadingerror = null;
    scan = () => new Promise<void>(() => undefined);
  };
}

const lookup = (
  over: Partial<Extract<KioskState['screen'], { s: 'lookup' }>> = {},
): KioskState => ({
  ...fresh(),
  screen: {
    s: 'lookup',
    kind: 'name_phone',
    direction: null,
    value: '',
    busy: false,
    missed: false,
    ...over,
  },
});
const code = (over: Partial<Extract<KioskState['screen'], { s: 'code' }>> = {}): KioskState => ({
  ...fresh(),
  screen: { s: 'code', value: '', busy: false, failed: false, ...over },
});
const MAYA = { handle: 'h1', firstName: 'Maya', serialTail: '42' };
const RAJ = { handle: 'h2', firstName: 'Raj', serialTail: '07' };
const ANA = { handle: 'h3', firstName: 'Ana', serialTail: '91' };
const choice = (v: KioskView, picked: string[] = []): KioskState => ({
  ...fresh(),
  screen: { s: 'view', view: v, since: T0, picked, via: 'lookup' },
});

type Walkin = Extract<KioskState['screen'], { s: 'walkin' }>;
const ADA = { firstName: 'Ada', lastName: 'Lovelace', email: 'ada@example.com', phone: '555 0142' };
const walkin = (over: Partial<Walkin> = {}, draft: Partial<Walkin['draft']> = {}): KioskState => ({
  ...fresh(WALKIN_CONFIG),
  screen: {
    s: 'walkin',
    i: 0,
    sending: false,
    picker: null,
    failed: false,
    ...over,
    draft: { ...emptyDraft(), details: ADA, ...draft },
  },
});
const SIGNED = {
  'v-terms': { agreed: true, typedName: 'Ada Lovelace' },
  'v-waiver': { agreed: false, typedName: 'Ada Lovelace' },
};

/** The New here flow, step by step. */
export const WALKIN_CASES: Record<string, () => KioskState> = {
  'walkin-details': () => walkin({}, { details: { firstName: 'Ada' } }),
  'walkin-details-full': () => walkin(),
  'walkin-terms': () => walkin({ i: 1 }),
  'walkin-waiver': () => walkin({ i: 2 }, { sign: SIGNED }),
  'walkin-guardian': () => walkin({ i: 2 }, { sign: SIGNED, minor: { on: true, name: 'Byron' } }),
  'walkin-host': () =>
    walkin({
      picker: {
        query: 'gra',
        results: [
          { id: 'h1', displayName: 'Grace Hopper' },
          { id: 'h2', displayName: 'Graham Bell' },
        ],
        busy: false,
        failed: false,
      },
    }),
  'walkin-review': () => walkin({ i: 3 }, { sign: SIGNED, hostId: 'h1', hostName: 'Grace Hopper' }),
  'walkin-review-failed': () => walkin({ i: 3, failed: true }, { sign: SIGNED }),
  'walkin-welcome': () =>
    view({
      screen: 'welcome',
      greet: 'Ada',
      hostName: 'Grace Hopper',
      hostNotified: true,
      handoff: { id: 'ho1', url: 'https://pass.example/h/ho1', expiresAt: T0 + 9 * 60_000 },
    }),
  'walkin-offline': () => ({
    ...fresh(WALKIN_CONFIG),
    net: { online: false, since: T0 },
    now: T0 + 2000,
  }),
};

/** Every K10a screen and K10b-1 panel state, from a core state. */
const helpWait = (over: Record<string, unknown>): KioskState => ({
  ...fresh(),
  screen: {
    s: 'help',
    phase: 'waiting',
    topic: 'kiosk_help',
    requestId: 'h1',
    onTheWay: false,
    since: T0,
    admit: null,
    ...over,
  } as never,
});

export const PANEL_CASES: Record<string, () => KioskState> = {
  'help-coming': () => helpWait({ onTheWay: true }),
  'help-nobody': () => helpWait({}),
  'help-admit': () => helpWait({ topic: 'kiosk_admit' }),
  'refused-ask': () => ({
    ...fresh(),
    lastRefusal: T0,
    screen: { s: 'view', view: { screen: 'see_desk' }, since: T0, picked: [], via: 'pass' },
  }),
  'lookup-entry': () => lookup(),
  'lookup-filled': () => lookup({ value: 'Alvarez 0142' }),
  'lookup-busy': () => lookup({ busy: true }),
  'lookup-missed': () => lookup({ missed: true }),
  'lookup-email': () => lookup({ kind: 'email', value: 'maya@example.com' }),
  'lookup-member': () => lookup({ kind: 'member', value: '' }),
  leaving: () => lookup({ direction: 'out', value: 'Alvarez 0142' }),
  'code-entry': () => code(),
  'code-partial': () => code({ value: 'K7H2' }),
  'code-full': () => code({ value: 'K7H2M9XC' }),
  'code-busy': () => code({ busy: true }),
  'code-failed': () => code({ failed: true }),
  'chooser-one': () => choice({ screen: 'choose', rows: [MAYA] }),
  'chooser-many': () => choice({ screen: 'choose', rows: [MAYA, RAJ, ANA] }),
  'chooser-partial': () => choice({ screen: 'partial', room: 2, rows: [MAYA, RAJ, ANA] }, ['h1']),
  'chooser-none': () => choice({ screen: 'choose', rows: [] }),
  'code-welcome': () =>
    choice({
      screen: 'welcome',
      greet: 'Maya',
      hostName: 'Dana',
      hostNotified: true,
      card: { band: 'in' },
    }),
};

const staff = (over: Partial<Extract<KioskState['screen'], { s: 'staff' }>> = {}): KioskState => ({
  ...fresh(),
  lastRefusal: T0 - 60_000,
  screen: {
    s: 'staff',
    phase: 'pin',
    busy: false,
    refusals: 0,
    error: null,
    who: null,
    challenge: null,
    touchedAt: T0,
    ...over,
  },
});
const MENU = { phase: 'menu', who: { name: 'Dana', role: 'Desk' } } as const;

/** The staff PIN pad and menu states. */
export const STAFF_CASES: Record<string, () => KioskState> = {
  'staff-pin': () => staff(),
  'staff-pin-bad': () => staff({ refusals: 1, error: 'PIN_INVALID' }),
  'staff-pin-locked': () => staff({ refusals: 3, error: 'KIOSK_PIN_LOCKED' }),
  'staff-menu': () => staff(MENU),
  'staff-menu-paused': () => ({ ...staff(MENU), halt: 'paused' }),
};

type Approval = Extract<KioskState['screen'], { s: 'approve' }>['approval'];
const approve = (approval: Approval): KioskState => ({
  ...fresh(),
  lastRefusal: T0 - 5000,
  lastRefusalId: 'sc1',
  screen: { s: 'approve', approval, busy: false, error: null, refusals: 0, touchedAt: T0 },
});
const GRANT = { grant: 'g1', expiresAt: T0 + 60_000 };

/** The manager's approval sheet: the details, and the PIN pad a Low badge asks for. */
export const APPROVE_CASES: Record<string, () => KioskState> = {
  'approve-details': () =>
    approve({
      ...GRANT,
      staff: { name: 'Jamie K.' },
      guest: { name: 'Sam P.', passType: 'Day pass', reason: 'full' },
    }),
  'approve-pin': () => approve({ ...GRANT, needsPin: true }),
};

/** Every K10a screen, from a core state. */
export const KIOSK_CASES: Record<string, () => KioskState> = {
  attract: () => fresh(),
  accepted: () => fresh({ ...CONFIG, screen: SCREEN_INFO }),
  'attract-livecode': () => fresh({ ...CONFIG, screen: { ...SCREEN_INFO, liveCodeMark: true } }),
  'accepted-none': () => fresh({ ...CONFIG, screen: SCREEN_EMPTY }),
  'accepted-camera': () => fresh({ ...CONFIG, screen: SCREEN_CAMERA_ONLY }),
  nfc: () => fresh({ ...CONFIG, nfcReader: { ...defaultNfcReaderSettings('kiosk'), use: true } }),
  few: () =>
    fresh({
      ...CONFIG,
      entries: { pass: true, findMe: false, code: true, walkIn: false, leaving: false },
    }),
  checking: () => ({
    ...fresh(),
    screen: { s: 'checking', source: 'pass', since: Date.now(), visible: true },
  }),
  'checking-stalled': () => ({
    ...fresh(),
    screen: { s: 'checking', source: 'pass', since: T0, visible: true },
  }),
  'checking-offline': () => ({
    ...fresh(),
    net: { online: false, since: T0 },
    screen: { s: 'checking', source: 'pass', since: T0, visible: true },
  }),
  welcome: () => view({ screen: 'welcome', greet: 'Maya', card: { band: 'in' } }),
  'welcome-livecode': () => {
    const w = KIOSK_CASES.welcome?.() as KioskState;
    return { ...w, config: { ...CONFIG, screen: { ...SCREEN_INFO, liveCodeMark: true } } };
  },
  reward: () =>
    view({ screen: 'welcome', greet: 'Maya', card: { band: 'in' }, reward: { ready: true } }),
  goodbye: () => view({ screen: 'goodbye', greet: 'Maya', card: { band: 'out' } }),
  'goodbye-livecode': () => {
    const g = KIOSK_CASES.goodbye?.() as KioskState;
    return { ...g, config: { ...CONFIG, screen: { ...SCREEN_INFO, liveCodeMark: true } } };
  },
  'see-desk': () => view({ screen: 'see_desk' }),
  locked: () => view({ screen: 'locked' }),
  closed: () => ({
    ...fresh({ ...CONFIG, hours: OPEN_DAILY }),
    halt: 'closed',
    now: T0 - 12 * HOUR,
  }),
  paused: () => ({ ...fresh(), halt: 'paused' }),
  offline: () => ({ ...fresh(), net: { online: false, since: T0 }, now: T0 + 2000 }),
  'offline-desk': () => ({ ...fresh(), net: { online: false, since: T0 }, now: T0 + 20_000 }),
  idle: () => ({ ...fresh(), idle: { lastInputAt: T0 - 22_000, warning: true }, now: T0 }),
};

const noop = () => undefined;
const done = async () => undefined;
const controller = {
  dispatch: noop,
  read: noop,
  askAdmit: () => true,
  staff: {
    lookup: done,
    admit: done,
    pause: done,
    resume: done,
    exit: done,
    unsent: async () => 3,
  } as never,
};

const ALL = { lookup: true, code: true, walkin: true, help: true };
/** `attract-none`, `-one` and `-three`: the home screen with fewer panels built. */
const PANEL_SETS: Record<string, typeof ALL> = {
  none: { lookup: false, code: false, walkin: false, help: false },
  one: { lookup: false, code: true, walkin: false, help: false },
  three: { lookup: true, code: true, walkin: true, help: false },
};

export function KioskVisual({ name }: { name: string }) {
  const [base = 'attract', set] = name.split('.');
  if (base === 'nfc') standInNfc();
  const state =
    (
      KIOSK_CASES[base] ??
      PANEL_CASES[base] ??
      WALKIN_CASES[base] ??
      STAFF_CASES[base] ??
      APPROVE_CASES[base] ??
      KIOSK_CASES.attract
    )?.() ?? fresh();
  return (
    <KioskStage
      state={state}
      controller={controller}
      brand={{ name: 'Rain City Fit', logoUrl: null }}
      panels={(set && PANEL_SETS[set]) || ALL}
    />
  );
}
