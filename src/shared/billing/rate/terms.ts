import { isSelfServe, nextPlan, planOf } from '../../catalog/offers.ts';
import type { CatalogPlan, MeterId, MeterTerms, PlanId } from '../../catalog/types.ts';
import { feeMinor, prorate } from './money.ts';
import type { PlanChange, RateInput, RateLine } from './types.ts';

export const planTerms = (input: RateInput, id: PlanId): CatalogPlan => {
  const p = planOf(input.catalog, id);
  if (!p) throw new RangeError(`unknown plan ${id}`);
  return p;
};

/** The discount class: plan, add-ons and event passes, never extras, never with annual or an overlay. */
export const discountPctOf = (input: RateInput): number =>
  input.discount && input.interval === 'month' && !input.overlay
    ? input.catalog.terms.discountClass.pct
    : 0;

export const metersOf = (input: RateInput, id: PlanId): Record<MeterId, MeterTerms> => {
  if (input.overlay) return input.overlay.meters;
  const m = planTerms(input, id).meters;
  if (!m) throw new RangeError(`plan ${id} is never billed`);
  return m;
};

export const changesOf = (input: RateInput): readonly PlanChange[] => input.changes ?? [];

/** The plans the period was on, starting plan first. */
export const pathOf = (input: RateInput, changes = changesOf(input)): PlanId[] => [
  input.plan,
  ...changes.map((c) => c.to),
];

export const term = (input: RateInput) => {
  if (!input.term) throw new RangeError('annual billing needs a term');
  const t = input.term;
  if (t.days <= 0 || t.daysLeft < 0 || t.daysLeft > t.days) throw new RangeError('term days');
  return t;
};

const annualOf = (input: RateInput, id: PlanId): number => {
  const a = planTerms(input, id).annualMinor;
  if (a === null) throw new RangeError(`plan ${id} has no annual price`);
  return a;
};

const monthlyOf = (input: RateInput, id: PlanId): number => {
  const m = planTerms(input, id).monthlyMinor;
  if (m === null) throw new RangeError(`plan ${id} has no monthly price`);
  return m;
};

/** The gap between two plans for one month: discounted monthly prices, or annual prices ÷ 12. */
export const gapMinor = (input: RateInput, from: PlanId, to: PlanId, pct: number): number =>
  input.interval === 'year'
    ? prorate(annualOf(input, to) - annualOf(input, from), 1, 12)
    : feeMinor(monthlyOf(input, to) - monthlyOf(input, from), pct);

/** D3: a chosen upgrade's price difference for the remaining local days (annual: to term end). */
export const upgradeProration = (
  input: RateInput,
  from: PlanId,
  to: PlanId,
  day: number,
  pct: number,
): number => {
  if (input.interval === 'month') {
    return feeMinor(
      monthlyOf(input, to) - monthlyOf(input, from),
      pct,
      input.days - day,
      input.days,
    );
  }
  const t = term(input);
  return prorate(
    annualOf(input, to) - annualOf(input, from),
    Math.max(t.daysLeft - day, 0),
    t.days,
  );
};

/** The plan fee billed in advance this period: monthly every month, annual when the term starts. */
export const planLines = (input: RateInput, pct: number): RateLine[] => {
  const o = input.overlay;
  const bill = input.interval === 'month' || term(input).starts;
  if (!bill) return [];
  const amountMinor = o
    ? o.priceMinor
    : input.interval === 'month'
      ? feeMinor(monthlyOf(input, input.plan), pct)
      : annualOf(input, input.plan);
  return amountMinor ? [{ kind: 'plan', amountMinor, timing: 'advance', plan: input.plan }] : [];
};

/** Annual months after a move: the gap between the plan now held and the plan the term was paid for. */
export const followOnLines = (input: RateInput): RateLine[] => {
  const paid = input.interval === 'year' ? input.term?.paidPlan : undefined;
  if (!paid || paid === input.plan) return [];
  const amountMinor = prorate(annualOf(input, input.plan) - annualOf(input, paid), 1, 12);
  return [{ kind: 'auto_up', amountMinor, timing: 'arrears', plan: paid, to: input.plan }];
};

/** Changes go up the ladder to self-serve plans; an AutoUp move goes one plan up; upgrades fall inside the period. */
export const checkChanges = (input: RateInput): void => {
  const changes = changesOf(input);
  if (changes.length && input.overlay) throw new RangeError('an overlay has no plan changes');
  let from = input.plan;
  for (const ch of changes) {
    const to = planTerms(input, ch.to);
    if (!isSelfServe(to) || (to.rank ?? -1) <= (planTerms(input, from).rank ?? -1)) {
      throw new RangeError(`no change from ${from} to ${ch.to}`);
    }
    if (ch.kind === 'auto_up' && nextPlan(input.catalog, from)?.id !== ch.to)
      throw new RangeError('AutoUp moves one plan');
    if (
      ch.kind === 'upgrade' &&
      !(Number.isInteger(ch.day) && ch.day >= 0 && ch.day < input.days)
    ) {
      throw new RangeError('upgrade day outside the period');
    }
    from = ch.to;
  }
};
