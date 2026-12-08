import { useMemo } from 'react';
import { CUSTOMER_COPY } from '../../shared/copy/scan-customer.ts';
import { STAFF_ACT_COPY } from '../../shared/copy/staff-sheet.ts';
import { customerDisplayDefaults } from '../../shared/scan-screen-defaults.ts';
import { ATTRACT_MS } from './marquee/idle.ts';
import { MarqueeScreen, type MarqueeScreenProps } from './marquee/marquee-screen.tsx';
import type { MarqueeExtras } from './marquee/presets/types.ts';
import { howtoOn, screenModules } from './marquee/screen-wiring.tsx';
import { StaffMenu } from './marquee/staff-menu.tsx';
import { VSTYLES } from './marquee/styles/index.ts';
import { scanBrandStyle } from './platform/scan-branding.tsx';
import { AcceptedHere } from './screen-modules/accepted.tsx';
import { EventInfo } from './screen-modules/event.tsx';
import { GetPass } from './screen-modules/get-pass.tsx';
import { Help } from './screen-modules/help.tsx';
import { Hours } from './screen-modules/hours.tsx';
import { HowToScan } from './screen-modules/howto.tsx';
import { InfoStack } from './screen-modules/info-stack.tsx';
import { Message } from './screen-modules/message.tsx';
import type { AcceptedPass, ReaderEdge } from './screen-modules/types.ts';
import { Wifi } from './screen-modules/wifi.tsx';
import { BadgeIn } from './staff-sheet/badge-in.tsx';

/** One gallery frame per Marquee slot: `?visual=1&surface=marquee&case=<name>`. */
export const MARQUEE_CASES = [
  'idle',
  'idle-tap',
  'idle-asleep',
  'paused',
  'staff',
  'staff-pin',
  'staff-pin-step',
  'staff-error',
  'reading',
  'reading-long',
  'in',
  'out',
  'desk',
  'value',
  'partial',
  'hold',
  'undone',
  'review',
  'offline',
  'failed',
] as const;
const READER_EDGES: readonly string[] = ['top', 'right', 'bottom', 'left'];
export type MarqueeCase = (typeof MARQUEE_CASES)[number];

const FIXTURE: Record<
  MarqueeCase,
  Pick<
    MarqueeScreenProps,
    'tone' | 'eyebrow' | 'note' | 'draft' | 'receipt' | 'partial' | 'hold' | 'nfc' | 'paused'
  >
> = {
  idle: { tone: 'ready' },
  'idle-tap': { tone: 'ready', nfc: true },
  'idle-asleep': { tone: 'ready' },
  paused: { tone: 'ready', paused: true },
  staff: { tone: 'ready' },
  'staff-pin': { tone: 'ready' },
  'staff-pin-step': { tone: 'ready' },
  'staff-error': { tone: 'ready' },
  reading: { tone: 'checking' },
  'reading-long': { tone: 'checking' },
  in: {
    tone: 'accepted',
    eyebrow: CUSTOMER_COPY.greet.replace('{name}', 'Priya'),
    note: 'Good until 10 PM',
  },
  out: { tone: 'checkedOut', eyebrow: 'See you soon' },
  desk: { tone: 'rejected' },
  value: {
    tone: 'accepted',
    receipt: { label: 'Paid', value: '$12.00', note: 'Balance $3.00' },
  },
  partial: { tone: 'accepted', partial: true, note: 'Paid $8.00 of $12.00' },
  hold: { tone: 'attention', hold: true },
  undone: { tone: 'undone' },
  review: {
    tone: 'review',
    draft: { label: CUSTOMER_COPY.toPay, value: '$12.00' },
    note: 'Balance $3.00',
  },
  offline: { tone: 'offline' },
  failed: { tone: 'failed' },
};

const pick = <T extends string>(v: string | null, all: readonly T[]): T | undefined =>
  all.find((a) => a === v);

/** `progress=3/5` */
function progressFromUrl(v: string | null): MarqueeExtras['progress'] {
  const m = /^(\d+)\/(\d+)$/.exec(v ?? '');
  return m ? { n: Number(m[1]), goal: Number(m[2]) } : undefined;
}

/** `preset`, `vs`, `route`, `rs` (route style), `desk`, `until`, `progress` and `staffed` choose the preset and style until the contract carries them. */
function extrasFromUrl(): MarqueeExtras {
  const q = new URLSearchParams(window.location.search);
  return {
    vstyle: pick(q.get('vs'), VSTYLES),
    route: pick(q.get('route'), ['l', 'r', 'a'] as const),
    routeStyle: pick(q.get('rs'), ['arrow', 'rail'] as const),
    deskRoute: pick(q.get('desk'), ['l', 'r'] as const),
    lane: q.get('lane') ?? undefined,
    person: q.get('person') ?? 'Priya Nair',
    staffed: q.get('staffed') !== '0',
    until: q.get('until') ?? undefined,
    progress: progressFromUrl(q.get('progress')),
  };
}

/** The gallery never drifts or dims: a frame is the same on every shot. */
const frozenClock = { setTimeout: () => 0, clearTimeout: () => undefined, now: () => Date.now() };
/** The attract dwell elapses at once, so the asleep frame needs no ten-minute wait. */
const dwelledClock = {
  setTimeout: (fn: () => void, ms: number) => (ms === ATTRACT_MS ? window.setTimeout(fn, 0) : 0),
  clearTimeout: (h: unknown) => window.clearTimeout(h as number),
  now: () => Date.now(),
};
/** A frame's reading clock: 400 ms in shows "Checking pass", 2 s in shows "Still checking…". */
const READING_NOW = 100_000;
const readingClockFor = (scenario: MarqueeCase) => ({
  since: READING_NOW - (scenario === 'reading-long' ? 2000 : 400),
  now: () => READING_NOW,
});
const noop = () => undefined;
/** `?bright=attract|sleep`: the dwell (one minute) elapses at once; sleep reads a clock inside the sleep hours. */
const BRIGHT_NOW = { attract: Date.UTC(2026, 11, 8, 18), sleep: Date.UTC(2026, 11, 8, 10) };
const brightClockFor = (bright: keyof typeof BRIGHT_NOW) => ({
  setTimeout: (fn: () => void, ms: number) => (ms === 60_000 ? window.setTimeout(fn, 0) : 0),
  clearTimeout: (h: unknown) => window.clearTimeout(h as number),
  now: () => BRIGHT_NOW[bright],
});

function staffFor(scenario: MarqueeCase) {
  if (scenario === 'staff' || scenario === 'staff-error')
    return (
      <div className="mq-staff">
        <StaffMenu
          device="Door 1 · Online · Web"
          paused={false}
          soundAvailable
          soundOn={false}
          error={scenario === 'staff-error' ? STAFF_ACT_COPY.again : null}
          onPauseToggle={noop}
          onSoundToggle={noop}
          onReload={noop}
          onDone={noop}
        />
      </div>
    );
  if (scenario === 'staff-pin' || scenario === 'staff-pin-step')
    return (
      <div className="mq-staff">
        <BadgeIn
          testId="mq-staff-pin"
          purpose="sheet"
          phase={scenario === 'staff-pin' ? 'read' : 'pin'}
          challenge={
            scenario === 'staff-pin' ? null : { id: 'pause', expiresAt: Date.now() + 20_000 }
          }
          allowStaffPin={false}
          ways={{ camera: true, hid: true, nfc: false }}
          now={() => 0}
          busy={false}
          error={null}
          shake={0}
          cancelLabel="Cancel"
          backLabel="Back"
          onPin={noop}
          onCancel={noop}
        />
      </div>
    );
  return undefined;
}

const ROWS = [
  { label: 'Ticket', value: 'General' },
  { label: 'Section', value: 'B' },
  { label: 'Row', value: '12' },
  { label: 'Seat', value: '7' },
];

const PASSES: AcceptedPass[] = [
  {
    key: 'a',
    name: 'Day pass',
    style: 'generic',
    colors: { bg: '#0b7a6f', fg: '#fff', label: '#d7f3ef' },
  },
  {
    key: 'b',
    name: 'Monthly',
    style: 'storeCard',
    colors: { bg: '#3b2f8f', fg: '#fff', label: '#d9d4ff' },
  },
  {
    key: 'c',
    name: 'Class pack',
    style: 'coupon',
    colors: { bg: '#b4531a', fg: '#fff', label: '#ffe2cc' },
  },
];

/** `?modules=accepted|howto|both` fills the idle modules slot with the info modules. */
function modulesFromUrl(params: URLSearchParams) {
  const m = params.get('modules');
  if (!m) return undefined;
  return (
    <>
      {m !== 'howto' ? (
        <AcceptedHere media={['wallet', 'print', 'tag']} passes={PASSES} more={0} look="inline" />
      ) : null}
      {m !== 'accepted' ? <HowToScan ways={['camera', 'nfc', 'typed']} /> : null}
    </>
  );
}

/** The door's info as production sends it, for `?wired=1`: the default modules through the real wiring. */
const WIRED_INFO = {
  media: ['wallet', 'print', 'tag'],
  passes: PASSES,
  more: 0,
  ways: ['camera', 'nfc', 'typed'],
  liveCodeMark: true,
} as unknown as Parameters<typeof screenModules>[1];
const wiredSettings = () =>
  customerDisplayDefaults() as unknown as Parameters<typeof screenModules>[0];

/** `?mods=hours,event,getpass,message,wifi,help` fills the modules slot with the info modules. */
function infoModules(params: URLSearchParams) {
  const on = (params.get('mods') ?? '').split(',');
  if (!on[0]) return undefined;
  const zone = 'America/Los_Angeles';
  const at = Date.UTC(2026, 11, 7, 6, 0);
  return (
    <InfoStack>
      {on.includes('hours') ? (
        <Hours kind="openUntil" at={at} now={at - 4 * 3_600_000} timeZone={zone} size="M" />
      ) : null}
      {on.includes('event') ? (
        <EventInfo name="Winter Showcase" startsAt={at} doorsAt={at - 3_600_000} timeZone={zone} />
      ) : null}
      {on.includes('getpass') ? <GetPass url="https://passbook.mobile/join/rain-city-fit" /> : null}
      {on.includes('message') ? <Message text="Bags are checked at the door" /> : null}
      {on.includes('wifi') ? <Wifi network="RainCityGuest" password="stayfit2026" /> : null}
      {on.includes('help') ? <Help /> : null}
    </InfoStack>
  );
}

export function MarqueeVisual({ params }: { params: URLSearchParams }) {
  const scenario = MARQUEE_CASES.find((c) => c === params.get('case')) ?? 'in';
  const extras = extrasFromUrl();
  // The validity is one line: a sent `until` replaces the fixture's own note about it.
  const fixture =
    extras.until && scenario === 'in' ? { ...FIXTURE.in, note: undefined } : FIXTURE[scenario];
  const bright = pick(params.get('bright'), ['attract', 'sleep'] as const);
  const brightClock = useMemo(() => (bright ? brightClockFor(bright) : null), [bright]);
  const brightProps = bright
    ? {
        brightness: {
          idleAfterMin: 1,
          sleep: [{ days: [1, 2, 3, 4, 5, 6, 7], from: '22:00', to: '06:00' }],
        },
        deviceType: 'customer' as const,
        roleOverlay: true,
        timeZone: 'America/Chicago',
      }
    : {};
  return (
    <MarqueeScreen
      {...extras}
      {...fixture}
      {...brightProps}
      rows={ROWS}
      replay={1}
      readingClock={readingClockFor(scenario)}
      clock={brightClock ?? (scenario === 'idle-asleep' ? dwelledClock : frozenClock)}
      brandName="Rain City Fit"
      logoUrl={null}
      staff={staffFor(scenario)}
      modules={
        params.get('wired') === '1'
          ? screenModules(wiredSettings(), WIRED_INFO)
          : (infoModules(params) ?? modulesFromUrl(params))
      }
      howto={
        params.get('wired') === '1'
          ? howtoOn(wiredSettings(), WIRED_INFO)
          : params.get('modules') === 'both' || params.get('modules') === 'howto'
      }
      seal={params.get('seal') === '1'}
      {...(params.get('wl') === '1' ? { whiteLabel: true } : {})}
      {...(READER_EDGES.includes(params.get('edge') as ReaderEdge)
        ? { edge: params.get('edge') as ReaderEdge }
        : {})}
      {...(params.get('buddy') ? { buddy: params.get('buddy') === '1' } : {})}
      {...(params.get('duo') === 'inside' || params.get('duo') === 'outside'
        ? { duo: params.get('duo') as 'inside' | 'outside' }
        : {})}
      style={scanBrandStyle({ accent: '#0b7a6f', logo: null })}
    />
  );
}
