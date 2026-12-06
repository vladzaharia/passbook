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
  idle: { tone: 'ready' },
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

export function MarqueeVisual({ name }: { name: string | null }) {
  const scenario = MARQUEE_CASES.find((c) => c === name) ?? 'in';
  return (
    <MarqueeScreen
      {...FIXTURE[scenario]}
      replay={1}
      brandName="Rain City Fit"
      logoUrl={null}
      style={scanBrandStyle({ accent: '#0b7a6f', logo: null })}
    />
  );
}
