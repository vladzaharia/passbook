import { billPath } from './auto-up.ts';
import { capFor, overCapLines } from './cap.ts';
import { applyCredits } from './credits.ts';
import { eventPassLines } from './event-pass.ts';
import { sumMinor } from './money.ts';
import { checkChanges, discountPctOf, pathOf, planTerms } from './terms.ts';
import type { RateEvidence, RateInput, RateLine, RateResult } from './types.ts';

const checkInput = (input: RateInput): void => {
  if (!Number.isInteger(input.days) || input.days < 1) throw new RangeError('period days');
  const plan = planTerms(input, input.plan);
  if (input.overlay) {
    if (input.plan !== input.overlay.basePlan) throw new RangeError('an overlay is on Enterprise');
    if (input.interval !== input.overlay.interval) throw new RangeError('overlay interval');
  } else if (plan.quoted) {
    throw new RangeError(`${input.plan} is billed through an overlay`);
  }
  checkChanges(input);
};

/** Every line of the period before credits, with its evidence. */
export const rateCore = (input: RateInput): { lines: RateLine[]; evidence: RateEvidence } => {
  checkInput(input);
  const plan = pathOf(input).at(-1) ?? input.plan;
  const pct = discountPctOf(input);
  const base = { plan, interval: input.interval, discountPct: pct, creditsLeft: [] };
  if (!input.overlay && !planTerms(input, input.plan).billable && !input.changes?.length) {
    // Unlimited and Developer are never billed; event passes are not sold on them, so this refuses any.
    eventPassLines(input, plan, pct);
    const evidence = { ...base, billedOn: plan, meters: [], extrasMinor: 0, capMinor: null };
    return { lines: [], evidence };
  }
  const { chosen, candidates } = billPath(input, pct);
  const capMinor = capFor(input, chosen.extrasPlan);
  const lines = [
    ...chosen.lines,
    ...overCapLines(chosen.extrasMinor, capMinor),
    ...eventPassLines(input, plan, pct),
  ];
  const evidence: RateEvidence = {
    ...base,
    billedOn: chosen.plan,
    meters: chosen.ratings,
    extrasMinor: chosen.extrasMinor,
    capMinor,
    ...(candidates ? { candidates } : {}),
    ...(chosen.unpriced.length ? { unpriced: chosen.unpriced } : {}),
  };
  return { lines, evidence };
};

/** Credits (D10); a statement never goes below zero: the excess carries forward as a credit. */
export const withCredits = <L extends { amountMinor: number }>(
  input: RateInput,
  lines: L[],
  evidence: RateEvidence,
): { lines: (L | RateLine)[]; total: number; evidence: RateEvidence } => {
  const sum = sumMinor(lines);
  const carry: RateLine[] =
    sum < 0 ? [{ kind: 'credit_carry', amountMinor: -sum, timing: 'arrears' }] : [];
  const credit = applyCredits(input.credits ?? [], Math.max(sum, 0), input.at);
  const all = [...lines, ...carry, ...credit.lines];
  const e = { ...evidence, creditsLeft: credit.left, ...(sum < 0 ? { carryMinor: -sum } : {}) };
  return { lines: all, total: sumMinor(all), evidence: e };
};

/**
 * Rates one period on the subscription's own plan: D1-D11, the discount class, overlays, event passes,
 * annual terms, chosen upgrades (D3), AutoUp moves (12-autoup.md rule 2a), the cap (D9) and credits (D10).
 * Money is integer cents; each line is rounded once, half-up.
 */
export const rateMonth = (input: RateInput): RateResult => {
  const { lines, evidence } = rateCore(input);
  return withCredits(input, lines, evidence);
};

/** The final statement for a close or cancel: the period's arrears only (its advance fees were billed at the start). */
export const rateFinal = (input: RateInput): RateResult => {
  const { lines, evidence } = rateCore(input);
  return withCredits(
    input,
    lines.filter((l) => l.timing === 'arrears'),
    evidence,
  );
};
