/** The Enterprise guide's Price step: Floor, Suggested, List equivalent and Quoted, all monthly (10-plan.md §5a.4). */
import type { Catalog } from '../../catalog/types.ts';
import type {
  CostModel,
  QuoteFigures,
  QuoteGuide,
  QuoteInput,
  QuoteMeter,
} from '../../contracts/quotes.ts';
import { baseCost, floorOf, marginPct, paymentFee } from './cost.ts';
import { listEquivalent } from './list-equivalent.ts';

/** Up to the cent, forgiving float noise, never -0. */
const up = (x: number): number => Math.max(0, Math.ceil(x - 1e-9));

const PER: Record<QuoteMeter, number> = { live_passes: 100, passes_issued: 100, emails: 1000 };
const METERS = Object.keys(PER) as QuoteMeter[];

const unitCost = (m: QuoteMeter, c: CostModel): number =>
  m === 'live_passes' ? c.livePassMonthMinor : m === 'emails' ? c.emailMinor : 0;

const perMeter = <T>(f: (m: QuoteMeter) => T) =>
  Object.fromEntries(METERS.map((m) => [m, f(m)])) as Record<QuoteMeter, T>;

/** The band factor for a monthly list equivalent. */
function bandOf(g: QuoteGuide, listMinor: number): number {
  for (const b of g.bands) if (b.belowMinor === null || listMinor < b.belowMinor) return b.factor;
  return g.bands[g.bands.length - 1]?.factor ?? 1;
}

export function quoteFigures(
  catalog: Catalog,
  input: QuoteInput,
  g: QuoteGuide,
  c: CostModel,
): QuoteFigures {
  const { volumes: v, features: f, terms: t } = input;
  const base = baseCost(v, f, c);
  const floorMinor = floorOf(base, t, g, c);
  const list = listEquivalent(catalog, v, f, input.customer.discountClass);
  const band = list ? bandOf(g, list.totalMinor) : 1;
  const valueMinor = list
    ? Math.round(
        (Math.round(list.totalMinor * band) +
          (f.uptimePct === '99.9' ? g.uplifts.uptime999Minor : 0) +
          (f.namedContact ? g.uplifts.namedContactMinor : 0)) *
          (1 - g.termDiscountPct[t.termMonths] / 100),
      )
    : null;
  const suggestedMinor = Math.max(
    floorMinor,
    valueMinor ?? 0,
    input.customer.budget?.lowMinor ?? 0,
  );
  const quotedMinor = input.quotedMinor ?? suggestedMinor;

  const share = g.rateCostSharePct / 100;
  const rateFloors = perMeter((m) => ({
    per: PER[m],
    minor: up((unitCost(m, c) * PER[m]) / share),
  }));
  const plan = list ? catalog.plans.find((p) => p.id === list.plan) : undefined;
  const rates = perMeter((m) => {
    const terms = plan?.meters?.[m];
    const listed =
      terms?.kind === 'blocks'
        ? Math.ceil(((terms.blockMinor * PER[m]) / terms.blockSize) * band)
        : 0;
    return { per: PER[m], minor: Math.max(rateFloors[m].minor, listed) };
  });
  const volumeOf: Record<QuoteMeter, number> = {
    live_passes: v.livePeak,
    passes_issued: v.issuedPerMonth,
    emails: v.emailsPerMonth,
  };
  const allowances = perMeter((m) => {
    const step = g.allowanceStep[m];
    const raw = volumeOf[m] * g.allowanceHeadroom;
    return step > 0 ? up(raw / step) * step : Math.ceil(raw);
  });

  const fee = paymentFee(quotedMinor, t, c);
  const lines = [
    ...(
      Object.entries(base.lines) as [QuoteFigures['cost']['lines'][number]['line'], number][]
    ).map(([line, minor]) => ({ line, minor: up(minor) })),
    { line: 'payment' as const, minor: up(fee) },
  ];
  const quotedMargin = marginPct(quotedMinor, base, t, c);
  return {
    cost: { totalMinor: up(base.total + fee), lines },
    floorMinor,
    listEquivalent: list,
    valueMinor,
    suggestedMinor,
    quotedMinor,
    rates,
    rateFloors,
    allowances,
    marginPct: { suggested: marginPct(suggestedMinor, base, t, c), quoted: quotedMargin },
    flags: {
      belowFloor: quotedMinor < floorMinor,
      belowBudget: input.customer.budget !== null && quotedMinor < input.customer.budget.lowMinor,
      marginTooLow: quotedMargin < g.minMarginPct,
    },
  };
}
