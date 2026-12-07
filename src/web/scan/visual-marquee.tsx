import { CUSTOMER_COPY } from '../../shared/copy/scan-customer.ts';
import { STAFF_ACT_COPY } from '../../shared/copy/staff-sheet.ts';
import { MarqueeScreen, type MarqueeScreenProps } from './marquee/marquee-screen.tsx';
import type { MarqueeExtras } from './marquee/presets/types.ts';
import { StaffMenu } from './marquee/staff-menu.tsx';
import { VSTYLES } from './marquee/styles/index.ts';
import { scanBrandStyle } from './platform/scan-branding.tsx';
import { EventInfo } from './screen-modules/event.tsx';
import { GetPass } from './screen-modules/get-pass.tsx';
import { Help } from './screen-modules/help.tsx';
import { Hours } from './screen-modules/hours.tsx';
import { InfoStack } from './screen-modules/info-stack.tsx';
import { Message } from './screen-modules/message.tsx';
import { Wifi } from './screen-modules/wifi.tsx';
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

/** `?mods=hours,event,getpass,message,wifi,help` fills the modules slot with the info modules. */
function infoModules(params: URLSearchParams) {
  const on = (params.get('mods') ?? '').split(',');
  if (!on[0]) return undefined;
  const zone = 'America/Los_Angeles';
  const at = Date.UTC(2026, 11, 7, 6, 0);
  return (
    <InfoStack>
      {on.includes('hours') ? <Hours kind="openUntil" at={at} timeZone={zone} size="M" /> : null}
      {on.includes('event') ? (
        <EventInfo name="Winter Showcase" startsAt={at} doorsAt={at - 3_600_000} timeZone={zone} />
      ) : null}
      {on.includes('getpass') ? <GetPass url="https://passbook.mobile/join/rain-city-fit" /> : null}
      {on.includes('message') ? <Message text="Bags are checked at the door" /> : null}
      {on.includes('wifi') ? <Wifi network="RainCityGuest" password="stayfit2026" /> : null}
      {on.includes('help') ? <Help buddy={params.get('preset') !== 'greeting'} /> : null}
    </InfoStack>
  );
}

export function MarqueeVisual({ params }: { params: URLSearchParams }) {
  const scenario = MARQUEE_CASES.find((c) => c === params.get('case')) ?? 'in';
  return (
    <MarqueeScreen
      {...extrasFromUrl()}
      {...FIXTURE[scenario]}
      rows={ROWS}
      modules={infoModules(params)}
      replay={1}
      clock={frozenClock}
      brandName="Rain City Fit"
      logoUrl={null}
      staff={staffFor(scenario)}
      style={scanBrandStyle({ accent: '#0b7a6f', logo: null })}
    />
  );
}
