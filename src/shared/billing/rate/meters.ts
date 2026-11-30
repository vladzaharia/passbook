import {
  BILLED_METERS,
  type BilledMeterId,
  type MeterId,
  type MeterTerms,
  type PlanId,
} from '../../catalog/types.ts';
import type { MeterRating, RateLine, RateUsage } from './types.ts';

export type Allowances = Partial<Record<BilledMeterId, number>>;

/** D5: each started block past the allowance is billed. `allow` overrides `included` (D3's last 7 days). */
const rateMeter = (
  meter: BilledMeterId,
  used: number,
  t: MeterTerms,
  allow?: number,
): MeterRating => {
  if (t.kind === 'hard') {
    const included = allow ?? t.included;
    return { meter, used, included, blocks: 0, extraMinor: 0, overHard: used > included };
  }
  if (t.kind !== 'blocks') {
    return { meter, used, included: null, blocks: 0, extraMinor: 0, overHard: false };
  }
  const included = allow ?? t.included;
  const blocks = used > included ? Math.ceil((used - included) / t.blockSize) : 0;
  return { meter, used, included, blocks, extraMinor: blocks * t.blockMinor, overHard: false };
};

export const rateMeters = (
  terms: Record<MeterId, MeterTerms>,
  usage: RateUsage,
  allow: Allowances = {},
): MeterRating[] => {
  for (const m of BILLED_METERS) {
    if (!Number.isSafeInteger(usage[m]) || usage[m] < 0) throw new RangeError(`usage ${m}`);
  }
  return BILLED_METERS.map((m) => rateMeter(m, usage[m], terms[m], allow[m]));
};

export const extrasOf = (ratings: readonly MeterRating[]): number =>
  ratings.reduce((n, r) => n + r.extraMinor, 0);

export const extraLines = (ratings: readonly MeterRating[], plan: PlanId): RateLine[] =>
  ratings
    .filter((r) => r.extraMinor > 0)
    .map((r) => ({
      kind: 'extra',
      amountMinor: r.extraMinor,
      timing: 'arrears',
      plan,
      meter: r.meter,
      quantity: r.blocks,
    }));

/** D3: an upgrade in the last 7 local days blends both plans' allowances by days (rounded up, for the customer). */
export const blendAllowances = (
  prev: Record<MeterId, MeterTerms>,
  next: Record<MeterId, MeterTerms>,
  day: number,
  days: number,
): Allowances => {
  const out: Allowances = {};
  for (const m of BILLED_METERS) {
    const a = prev[m];
    const b = next[m];
    if (b.kind !== 'blocks' || (a.kind !== 'blocks' && a.kind !== 'hard')) continue;
    out[m] = Math.ceil((a.included * day + b.included * (days - day)) / days);
  }
  return out;
};
