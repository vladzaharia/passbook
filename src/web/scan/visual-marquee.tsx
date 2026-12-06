import { CUSTOMER_COPY } from '../../shared/copy/scan-customer.ts';
import { MarqueeScreen, type MarqueeScreenProps } from './marquee/marquee-screen.tsx';
import { StaffMenu } from './marquee/staff-menu.tsx';
import { scanBrandStyle } from './platform/scan-branding.tsx';
import { BadgeIn } from './staff-sheet/badge-in.tsx';

/** One gallery frame per Marquee slot: `?visual=1&surface=marquee&case=<name>`. */
export const MARQUEE_CASES = [
  'idle',
  'idle-tap',
  'paused',
  'staff',
  'staff-pin',
  'reading',
  'in',
  'out',
  'desk',
  'undone',
  'review',
  'hold',
  'offline',
  'failed',
] as const;
export type MarqueeCase = (typeof MARQUEE_CASES)[number];

const FIXTURE: Record<
  MarqueeCase,
  Pick<MarqueeScreenProps, 'tone' | 'eyebrow' | 'note' | 'draft' | 'hold' | 'nfc' | 'paused'>
> = {
  idle: { tone: 'ready' },
  'idle-tap': { tone: 'ready', nfc: true },
  paused: { tone: 'ready', paused: true },
  staff: { tone: 'ready' },
  'staff-pin': { tone: 'ready' },
  reading: { tone: 'checking' },
  in: {
    tone: 'accepted',
    eyebrow: CUSTOMER_COPY.greet.replace('{name}', 'Priya'),
    note: 'Good until 10 PM',
  },
  out: { tone: 'checkedOut', eyebrow: 'See you soon' },
  desk: { tone: 'rejected' },
  undone: { tone: 'undone' },
  review: {
    tone: 'review',
    draft: { label: CUSTOMER_COPY.toPay, value: '$12.00' },
    note: 'Balance $3.00',
  },
  hold: { tone: 'accepted', hold: true },
  offline: { tone: 'offline' },
  failed: { tone: 'failed' },
};

/** The gallery never drifts or dims: a frame is the same on every shot. */
const frozenClock = { setTimeout: () => 0, clearTimeout: () => undefined };
const noop = () => undefined;

function staffFor(scenario: MarqueeCase) {
  if (scenario === 'staff')
    return (
      <div className="mq-staff">
        <StaffMenu
          who="Dana Reyes"
          device="Door 1 · Online · Web"
          paused={false}
          soundAvailable
          onPauseToggle={noop}
          onDone={noop}
        />
      </div>
    );
  if (scenario === 'staff-pin')
    return (
      <div className="mq-staff">
        <BadgeIn
          testId="mq-staff-pin"
          purpose="sheet"
          phase="read"
          challenge={null}
          allowStaffPin
          ways={{ camera: false, hid: false, nfc: false }}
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

export function MarqueeVisual({ params }: { params: URLSearchParams }) {
  const scenario = MARQUEE_CASES.find((c) => c === params.get('case')) ?? 'in';
  return (
    <MarqueeScreen
      {...FIXTURE[scenario]}
      rows={ROWS}
      replay={1}
      clock={frozenClock}
      brandName="Rain City Fit"
      logoUrl={null}
      staff={staffFor(scenario)}
      style={scanBrandStyle({ accent: '#0b7a6f', logo: null })}
    />
  );
}
