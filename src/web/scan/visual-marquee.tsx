import { CUSTOMER_COPY } from '../../shared/copy/scan-customer.ts';
import type { MarqueeExtras } from './marquee/presets/types.ts';
import { VSTYLES } from './marquee/styles/index.ts';
import { MarqueeScreen, type MarqueeScreenProps } from './marquee/marquee-screen.tsx';
import { scanBrandStyle } from './platform/scan-branding.tsx';

/** One gallery frame per Marquee slot: `?visual=1&surface=marquee&case=<name>`. */
export const MARQUEE_CASES = [
  'idle',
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
  Pick<MarqueeScreenProps, 'tone' | 'eyebrow' | 'note' | 'draft' | 'receipt' | 'partial' | 'hold'>
> = {
  idle: { tone: 'ready' },
  reading: { tone: 'checking' },
  in: { tone: 'accepted', eyebrow: 'Welcome, Priya', note: 'Good until 10 PM' },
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
    draft: { label: CUSTOMER_COPY.eyebrowChecking, value: '$12.00' },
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
    preset: pick(q.get('preset'), ['validator', 'receipt', 'frame'] as const),
    vstyle: pick(q.get('vs'), VSTYLES),
    route: pick(q.get('route'), ['l', 'r', 'a'] as const),
    deskRoute: pick(q.get('desk'), ['l', 'r'] as const),
    lane: q.get('lane') ?? undefined,
    person: q.get('person') ?? 'Priya Nair',
    staffed: q.get('staffed') !== '0',
  };
}

export function MarqueeVisual({ name }: { name: string | null }) {
  const scenario = MARQUEE_CASES.find((c) => c === name) ?? 'in';
  return (
    <MarqueeScreen
      {...extrasFromUrl()}
      {...FIXTURE[scenario]}
      replay={1}
      brandName="Rain City Fit"
      logoUrl={null}
      style={scanBrandStyle({ accent: '#0b7a6f', logo: null })}
    />
  );
}
