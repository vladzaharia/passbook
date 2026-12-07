import { CUSTOMER_COPY } from '../../shared/copy/scan-customer.ts';
import { STAFF_ACT_COPY } from '../../shared/copy/staff-sheet.ts';
import { MarqueeScreen, type MarqueeScreenProps } from './marquee/marquee-screen.tsx';
import type { MarqueeExtras } from './marquee/presets/types.ts';
import { StaffMenu } from './marquee/staff-menu.tsx';
import { VSTYLES } from './marquee/styles/index.ts';
import { scanBrandStyle } from './platform/scan-branding.tsx';
import { AcceptedHere } from './screen-modules/accepted.tsx';
import { HowToScan } from './screen-modules/howto.tsx';
import type { AcceptedPass } from './screen-modules/types.ts';
import { BadgeIn } from './staff-sheet/badge-in.tsx';

/** One gallery frame per Marquee slot: `?visual=1&surface=marquee&case=<name>`. */
export const MARQUEE_CASES = [
  'idle',
  'idle-tap',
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

/** `preset`, `vs`, `route` and `staffed` choose the preset and style until the contract carries them. */
function extrasFromUrl(): MarqueeExtras {
  const q = new URLSearchParams(window.location.search);
  return {
    vstyle: pick(q.get('vs'), VSTYLES),
    route: pick(q.get('route'), ['l', 'r', 'a'] as const),
    deskRoute: pick(q.get('desk'), ['l', 'r'] as const),
    lane: q.get('lane') ?? undefined,
    person: q.get('person') ?? 'Priya Nair',
    staffed: q.get('staffed') !== '0',
  };
}

/** The gallery never drifts or dims: a frame is the same on every shot. */
const frozenClock = { setTimeout: () => 0, clearTimeout: () => undefined };
/** A frame's reading clock: 400 ms in shows "Checking pass", 2 s in shows "Still checking…". */
const READING_NOW = 100_000;
const readingClockFor = (scenario: MarqueeCase) => ({
  since: READING_NOW - (scenario === 'reading-long' ? 2000 : 400),
  now: () => READING_NOW,
});
const noop = () => undefined;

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

export function MarqueeVisual({ params }: { params: URLSearchParams }) {
  const scenario = MARQUEE_CASES.find((c) => c === params.get('case')) ?? 'in';
  return (
    <MarqueeScreen
      {...extrasFromUrl()}
      {...FIXTURE[scenario]}
      rows={ROWS}
      replay={1}
      readingClock={readingClockFor(scenario)}
      clock={frozenClock}
      brandName="Rain City Fit"
      logoUrl={null}
      staff={staffFor(scenario)}
      modules={modulesFromUrl(params)}
      style={scanBrandStyle({ accent: '#0b7a6f', logo: null })}
    />
  );
}
