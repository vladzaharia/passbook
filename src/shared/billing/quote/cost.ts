/** What an Enterprise org costs PassBook a month, and the floor that cost sets (10-plan.md §5a.4). */
import type {
  CostModel,
  QuoteFeatures,
  QuoteGuide,
  QuoteTerms,
  QuoteVolumes,
} from '../../contracts/quotes.ts';

export type CostLineId = 'live_passes' | 'emails' | 'scanners' | 'support' | 'payment';

export interface BaseCost {
  /** Fractional minor units, before the payment fee. */
  lines: Record<Exclude<CostLineId, 'payment'>, number>;
  total: number;
}

/** Live passes cost per pass-month, averaged over the year: the peak holds for `peakMonths`. */
export function baseCost(v: QuoteVolumes, f: QuoteFeatures, m: CostModel): BaseCost {
  const lines = {
    live_passes: ((v.livePeak * v.peakMonths) / 12) * m.livePassMonthMinor,
    emails: v.emailsPerMonth * m.emailMinor,
    scanners: v.scanners * m.scannerMonthMinor,
    support: (f.namedContact ? m.namedContactHours : m.supportHours) * m.supportHourMinor,
  };
  return { lines, total: lines.live_passes + lines.emails + lines.scanners + lines.support };
}

/** The fee cap, as a monthly amount: one invoice a month, or one a year. */
const monthlyCap = (t: QuoteTerms, m: CostModel) =>
  t.billing === 'monthly' ? m.paymentFeeCapMinor : m.paymentFeeCapMinor / 12;

/** The payment fee a month at a monthly price. */
export const paymentFee = (priceMinor: number, t: QuoteTerms, m: CostModel): number =>
  Math.min((priceMinor * m.paymentFeePct) / 100, monthlyCap(t, m));

/** Gross margin at a monthly price, in percent; 0 at a zero price. */
export function marginPct(priceMinor: number, base: BaseCost, t: QuoteTerms, m: CostModel): number {
  if (priceMinor <= 0) return 0;
  const cost = base.total + paymentFee(priceMinor, t, m);
  return Math.round(((priceMinor - cost) / priceMinor) * 1000) / 10;
}

/**
 * Floor = max(minimum, cost ÷ (1 − margin)), where the cost includes the fee at the floor itself. The fee is
 * linear up to its cap and flat after, so the fixed point is one of two closed forms.
 */
export function floorOf(base: BaseCost, t: QuoteTerms, g: QuoteGuide, m: CostModel): number {
  const share = 1 - g.floorMarginPct / 100;
  const pct = m.paymentFeePct / 100;
  const cap = monthlyCap(t, m);
  const linear = share > pct ? base.total / (share - pct) : Number.POSITIVE_INFINITY;
  const price = linear * pct <= cap ? linear : (base.total + cap) / share;
  return Math.max(g.floorMinMinor, Math.ceil(price - 1e-9));
}
