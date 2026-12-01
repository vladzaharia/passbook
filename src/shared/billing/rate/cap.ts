import { nextPlan } from '../../catalog/offers.ts';
import type { PlanId } from '../../catalog/types.ts';
import { planTerms } from './terms.ts';
import type { RateInput, RateLine } from './types.ts';

/**
 * D9 and rule 5: a custom cap, else the next self-serve plan's list monthly price (its own at the top of the ladder),
 * re-based to the plan billed. An overlay has only a custom cap.
 */
export const capFor = (input: RateInput, billedOn: PlanId): number | null => {
  if (input.capMinor !== undefined) {
    if (!Number.isSafeInteger(input.capMinor) || input.capMinor < 0) throw new RangeError('cap');
    return input.capMinor;
  }
  if (input.overlay) return null;
  return (
    nextPlan(input.catalog, billedOn)?.monthlyMinor ??
    planTerms(input, billedOn).monthlyMinor ??
    null
  );
};

/** The cap always clamps: extras past it are never billed, shown as one discount line. */
export const overCapLines = (extrasMinor: number, capMinor: number | null): RateLine[] =>
  capMinor !== null && extrasMinor > capMinor
    ? [{ kind: 'over_cap', amountMinor: capMinor - extrasMinor, timing: 'arrears' }]
    : [];
