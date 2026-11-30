import type { PlanId } from '../../catalog/types.ts';
import { addonFeeLines, addonGroups, addonMoveLines } from './addons.ts';
import { blendAllowances, extraLines, extrasOf, rateMeters } from './meters.ts';
import { sumMinor } from './money.ts';
import { followOnLines, gapMinor, metersOf, planLines, upgradeProration } from './terms.ts';
import type { MeterRating, PlanChange, RateInput, RateLine } from './types.ts';

/** One way through the period, before the cap, event passes and credits. */
export interface PathRating {
  /** The plan the path ends on, whose allowances rate the month. */
  plan: PlanId;
  lines: RateLine[];
  ratings: MeterRating[];
  extrasMinor: number;
  totalMinor: number;
  unpriced: string[];
}

const LAST_DAYS = 7;

/**
 * Rates the period along `changes`: the starting plan's fees in advance, then per change its price line
 * (a D3 proration, or rule 2a's whole gap) and add-on lines, then extras on the last plan for the whole month.
 * An upgrade in the last 7 local days rates on blended allowances (D3).
 */
export const ratePath = (
  input: RateInput,
  changes: readonly PlanChange[],
  pct: number,
): PathRating => {
  const fees = addonFeeLines(input, pct);
  const groups = addonGroups(input, pct);
  const lines: RateLine[] = [...planLines(input, pct), ...fees.lines, ...followOnLines(input)];
  let from = input.plan;
  let prev = input.plan;
  for (const ch of changes) {
    const amountMinor =
      ch.kind === 'upgrade'
        ? upgradeProration(input, from, ch.to, ch.day, pct)
        : gapMinor(input, from, ch.to, pct);
    const kind = ch.kind === 'upgrade' ? 'proration' : 'auto_up';
    if (amountMinor) lines.push({ kind, amountMinor, timing: 'arrears', plan: from, to: ch.to });
    lines.push(...addonMoveLines(input, pct, groups, from, ch));
    prev = from;
    from = ch.to;
  }
  const last = changes.at(-1);
  const allow =
    last?.kind === 'upgrade' && input.days - last.day <= LAST_DAYS
      ? blendAllowances(metersOf(input, prev), metersOf(input, from), last.day, input.days)
      : {};
  const ratings = rateMeters(metersOf(input, from), input.usage, allow);
  lines.push(...extraLines(ratings, from));
  return {
    plan: from,
    lines,
    ratings,
    extrasMinor: extrasOf(ratings),
    totalMinor: sumMinor(lines),
    unpriced: fees.unpriced,
  };
};
