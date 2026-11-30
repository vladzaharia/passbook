import { addonAnnualMinor, nextPlan } from '../../catalog/offers.ts';
import type { PlanId } from '../../catalog/types.ts';
import { addonGroups, addonMoveLines, costOn } from './addons.ts';
import { type PathRating, ratePath } from './changes.ts';
import { extrasOf, rateMeters } from './meters.ts';
import { prorate, sumMinor } from './money.ts';
import { changesOf, checkChanges, discountPctOf, gapMinor, metersOf, pathOf } from './terms.ts';
import type { PlanChange, RateCandidate, RateInput } from './types.ts';

/** Rule 2a's guarantee: the full path, and the path cut before each AutoUp move. */
const candidatePaths = (changes: readonly PlanChange[]): (readonly PlanChange[])[] => [
  changes,
  ...changes.flatMap((c, i) => (c.kind === 'auto_up' ? [changes.slice(0, i)] : [])),
];

/** Rates each candidate unclamped and keeps the lowest; a tie keeps the full path. */
export const billPath = (
  input: RateInput,
  pct: number,
): { chosen: PathRating; candidates?: RateCandidate[] } => {
  const rated = candidatePaths(changesOf(input)).map((p) => ratePath(input, p, pct));
  const [full, ...rest] = rated;
  if (!full) throw new RangeError('no path');
  const chosen = rest.reduce((best, r) => (r.totalMinor < best.totalMinor ? r : best), full);
  if (!rest.length) return { chosen };
  return { chosen, candidates: rated.map((r) => ({ plan: r.plan, totalMinor: r.totalMinor })) };
};

export interface AutoUpCheck {
  eligible: boolean;
  /** The plan a move goes to. */
  to: PlanId | null;
  /** Own extras minus the next plan's extras, both on list prices and plain allowances, unclamped. */
  diffMinor: number;
  gapMinor: number;
  /** What the add-ons the next plan includes or maps save this month (12-autoup.md; never clamped). */
  savingMinor: number;
  effectiveGapMinor: number;
  /** Diff > effective gap; a tie does not move. */
  fires: boolean;
}

const INERT: AutoUpCheck = {
  eligible: false,
  to: null,
  diffMinor: 0,
  gapMinor: 0,
  savingMinor: 0,
  effectiveGapMinor: 0,
  fires: false,
};

/**
 * The AutoUp trigger on the month's figures (rule 1), from the plan the period is on now.
 * Event passes, credits and prorations are not counted. Annual: monthly equivalents.
 */
export const autoUpCheck = (input: RateInput): AutoUpCheck => {
  checkChanges(input);
  const c = input.catalog;
  const plan = pathOf(input).at(-1) ?? input.plan;
  const next = input.overlay ? null : nextPlan(c, plan);
  if (!next || !c.switches.autoUp.on || !c.switches.autoUp.plans.includes(plan)) return INERT;
  const pct = discountPctOf(input);
  const diffMinor =
    extrasOf(rateMeters(metersOf(input, plan), input.usage)) -
    extrasOf(rateMeters(metersOf(input, next.id), input.usage));
  const gap = gapMinor(input, plan, next.id, pct);
  const groups = addonGroups(input, pct);
  let from = input.plan;
  for (const ch of changesOf(input)) {
    addonMoveLines(input, pct, groups, from, ch);
    from = ch.to;
  }
  const savingMinor =
    input.interval === 'month'
      ? -sumMinor(addonMoveLines(input, pct, groups, plan, { kind: 'auto_up', to: next.id }))
      : prorate(
          groups.reduce((n, g) => {
            const cost = costOn(input, g, next.id);
            return g.listMinor && cost !== null ? n + addonAnnualMinor(g.listMinor - cost) : n;
          }, 0),
          1,
          12,
        );
  const effectiveGapMinor = gap - savingMinor;
  return {
    eligible: true,
    to: next.id,
    diffMinor,
    gapMinor: gap,
    savingMinor,
    effectiveGapMinor,
    fires: diffMinor > effectiveGapMinor,
  };
};
