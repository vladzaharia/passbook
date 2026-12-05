import type { PlanId } from '../../catalog/types.ts';
import { addonFeeLines, addonGroups, addonMoveLines } from './addons.ts';
import { blendAllowances, extraLines, extrasOf, rateMeters, type Segment } from './meters.ts';
import { sumMinor } from './money.ts';
import {
  followOnLines,
  gapMinor,
  metersOf,
  planLines,
  planTerms,
  termCreditLines,
  upgradeProration,
} from './terms.ts';
import type { MeterRating, PlanChange, RateInput, RateLine } from './types.ts';

/** One way through the period, before the cap, event passes and credits. */
export interface PathRating {
  /** The plan the path ends on. */
  plan: PlanId;
  /** The last billed plan of the path: the extras line names it and the cap is re-based on it. */
  extrasPlan: PlanId;
  /** Starting plan first. */
  path: PlanId[];
  lines: RateLine[];
  /** Annual add-on settlements past this period: billed whichever path wins (rule 2a). */
  future: RateLine[];
  ratings: MeterRating[];
  extrasMinor: number;
  /** `lines` only. */
  totalMinor: number;
  unpriced: string[];
}

const LAST_DAYS = 7;

/**
 * D3: an upgrade with more than 7 local days left, or an AutoUp move, puts the whole period on the new plan;
 * an upgrade in the last 7 days adds a segment.
 */
const segmentsOf = (input: RateInput, changes: readonly PlanChange[]) => {
  let segs: { plan: PlanId; start: number }[] = [{ plan: input.plan, start: 0 }];
  for (const ch of changes) {
    if (ch.kind === 'upgrade' && input.days - ch.day <= LAST_DAYS) {
      segs.push({ plan: ch.to, start: ch.day });
    } else {
      segs = [{ plan: ch.to, start: 0 }];
    }
  }
  return segs.map(
    (s, i): Segment => ({
      terms: planTerms(input, s.plan).billable ? metersOf(input, s.plan) : null,
      days: (segs[i + 1]?.start ?? input.days) - s.start,
    }),
  );
};

/**
 * Rates the period along `changes`: the starting plan's fees in advance, then per change its price line
 * (a D3 proration, or rule 2a's whole gap) and add-on lines, then extras on the last plan for the whole month.
 * Upgrades in the last 7 local days rate on blended allowances (D3).
 */
export const ratePath = (
  input: RateInput,
  changes: readonly PlanChange[],
  pct: number,
): PathRating => {
  const fees = addonFeeLines(input, pct);
  const groups = addonGroups(input, pct);
  const lines: RateLine[] = [
    ...planLines(input, pct),
    ...fees.lines,
    ...followOnLines(input),
    ...termCreditLines(input, pct),
  ];
  const future: RateLine[] = [];
  let from = input.plan;
  for (const ch of changes) {
    const amountMinor =
      ch.kind === 'upgrade'
        ? upgradeProration(input, from, ch.to, ch.day, pct)
        : gapMinor(input, from, ch.to, pct);
    const kind = ch.kind === 'upgrade' ? 'proration' : 'auto_up';
    if (amountMinor) lines.push({ kind, amountMinor, timing: 'arrears', plan: from, to: ch.to });
    lines.push(...addonMoveLines(input, pct, groups, from, ch, future));
    from = ch.to;
  }
  // A plan never billed has no meters: the month's usage is rated on the last billed plan of the path.
  const extrasPlan =
    [input.plan, ...changes.map((c) => c.to)].filter((p) => planTerms(input, p).billable).at(-1) ??
    from;
  const last = metersOf(input, extrasPlan);
  const segs = segmentsOf(input, changes);
  // D3: a move onto a plan never billed with more than 7 local days left puts the whole period on it: no extras.
  const unbilled = segs.length === 1 && segs[0]?.terms === null;
  const allow = segs.length > 1 ? blendAllowances(segs, last, input.days) : {};
  const ratings = unbilled ? [] : rateMeters(last, input.usage, allow);
  lines.push(...extraLines(ratings, extrasPlan));
  return {
    plan: from,
    extrasPlan,
    path: [input.plan, ...changes.map((c) => c.to)],
    lines,
    future,
    ratings,
    extrasMinor: extrasOf(ratings),
    totalMinor: sumMinor(lines),
    unpriced: fees.unpriced,
  };
};
