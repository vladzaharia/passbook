import { CUSTOMER_COPY } from '../../shared/copy/scan-customer.ts';
import { MarqueeScreen, type MarqueeScreenProps } from './marquee/marquee-screen.tsx';
import { scanBrandStyle } from './platform/scan-branding.tsx';

/** One gallery frame per Marquee slot: `?visual=1&surface=marquee&case=<name>`. */
export const MARQUEE_CASES = [
  'idle',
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
  Pick<MarqueeScreenProps, 'tone' | 'eyebrow' | 'note' | 'draft' | 'hold'>
> = {
  idle: { tone: 'ready', note: 'Open until 10 PM' },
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
      brandName="Rain City Fit"
      logoUrl={null}
      style={scanBrandStyle({ accent: '#0b7a6f', logo: null })}
    />
  );
}
