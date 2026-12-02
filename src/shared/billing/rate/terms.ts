import { isSelfServe, nextPlan, planOf } from '../../catalog/offers.ts';
import type { CatalogPlan, MeterId, MeterTerms, PlanId } from '../../catalog/types.ts';
import { feeMinor, prorate } from './money.ts';
import type { AnnualTerm, PlanChange, RateInput, RateLine } from './types.ts';

export const planTerms = (input: RateInput, id: PlanId): CatalogPlan => {
  const p = planOf(input.catalog, id);
  if (!p) throw new RangeError(`unknown plan ${id}`);
  return p;
};

/** The discount class: never with an overlay; with annual only when the catalog says so. */
export const discountPctOf = (input: RateInput): number => {
  const dc = input.catalog.terms.discountClass;
  const annualOk: boolean = dc.withAnnual;
  return input.discount && (input.interval === 'month' || annualOk) && !input.overlay ? dc.pct : 0;
};

/** The discount on plan prices, when the class covers them. */
export const planPct = (input: RateInput, pct: number): number => {
  const on: boolean = input.catalog.terms.discountClass.onPlan;
  return on ? pct : 0;
};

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
  if (t.starts && t.paidPlan !== undefined && t.paidPlan !== input.plan) {
    throw new RangeError('a term that starts is paid for its own plan');
  }
  return t;
};

/** Unlimited and Developer cost nothing, so a change from them bills the new plan's whole price. */
const annualOf = (input: RateInput, id: PlanId): number => {
  if (!planTerms(input, id).billable) return 0;
  const a = planTerms(input, id).annualMinor;
  if (a === null) throw new RangeError(`plan ${id} has no annual price`);
  return a;
};

const monthlyOf = (input: RateInput, id: PlanId): number => {
  if (!planTerms(input, id).billable) return 0;
  const m = planTerms(input, id).monthlyMinor;
  if (m === null) throw new RangeError(`plan ${id} has no monthly price`);
  return m;
};

/** The gap between two plans for one month: discounted monthly prices, or annual prices ÷ 12. */
export const gapMinor = (input: RateInput, from: PlanId, to: PlanId, pct: number): number =>
  input.interval === 'year'
    ? feeMinor(annualOf(input, to) - annualOf(input, from), planPct(input, pct), 1, 12)
    : feeMinor(monthlyOf(input, to) - monthlyOf(input, from), planPct(input, pct));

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
      planPct(input, pct),
      input.days - day,
      input.days,
    );
  }
  const t = term(input);
  // A term given up at the period end is paid for the rest of the period only; the credit takes back the rest.
  const left = t.leaves ? Math.min(t.daysLeft, input.days) : t.daysLeft;
  return feeMinor(
    annualOf(input, to) - annualOf(input, from),
    planPct(input, pct),
    Math.max(left - day, 0),
    t.days,
  );
};

/** What is left of an annual term at `daysLeft` of `days`: the fee is paid, so this is what a move to monthly credits. */
export const unusedTermMinor = (
  annualMinor: number,
  t: Pick<AnnualTerm, 'days' | 'daysLeft'>,
  pct = 0,
): number => feeMinor(annualMinor, pct, t.daysLeft, t.days);

/** The annual term given up at the period end: its unused days at the plan the term was paid for (S1 R10). */
export const termCreditLines = (input: RateInput, pct: number): RateLine[] => {
  const left = input.interval === 'year' ? input.term?.leaves : undefined;
  if (!left || !input.term) return [];
  const amountMinor = -unusedTermMinor(
    annualOf(input, input.plan),
    { days: input.term.days, daysLeft: left },
    planPct(input, pct),
  );
  return amountMinor
    ? [{ kind: 'proration', amountMinor, timing: 'arrears', plan: input.plan }]
    : [];
};

/** The plan fee billed in advance this period: monthly every month, annual when the term starts. */
export const planLines = (input: RateInput, pct: number): RateLine[] => {
  const o = input.overlay;
  const bill = input.interval === 'month' || term(input).starts;
  if (!bill) return [];
  const amountMinor = o
    ? o.priceMinor
    : input.interval === 'month'
      ? feeMinor(monthlyOf(input, input.plan), planPct(input, pct))
      : feeMinor(annualOf(input, input.plan), planPct(input, pct));
  return amountMinor ? [{ kind: 'plan', amountMinor, timing: 'advance', plan: input.plan }] : [];
};

/** Annual months after a move: the gap between the plan now held and the plan the term was paid for. */
export const followOnLines = (input: RateInput): RateLine[] => {
  const paid = input.interval === 'year' ? input.term?.paidPlan : undefined;
  if (!paid || paid === input.plan) return [];
  const amountMinor = prorate(annualOf(input, input.plan) - annualOf(input, paid), 1, 12);
  return [{ kind: 'auto_up', amountMinor, timing: 'arrears', plan: paid, to: input.plan }];
};

/**
 * An AutoUp move goes one plan up the ladder to a self-serve plan; an `upgrade` is a chosen plan change, which a
 * platform admin may also make downward or onto a plan never billed. Chosen changes fall inside the period, in day order.
 */
export const checkChanges = (input: RateInput): void => {
  const changes = changesOf(input);
  if (changes.length && input.overlay) throw new RangeError('an overlay has no plan changes');
  let from = input.plan;
  let day = 0;
  for (const ch of changes) {
    const to = planTerms(input, ch.to);
    // A platform admin sets any plan with a published price, up or down or onto one never billed; an AutoUp goes up.
    const reachable =
      ch.kind === 'upgrade'
        ? !to.quoted && ch.to !== from
        : isSelfServe(to) && (to.rank ?? -1) > (planTerms(input, from).rank ?? -1);
    if (!reachable) throw new RangeError(`no change from ${from} to ${ch.to}`);
    if (ch.kind === 'auto_up' && nextPlan(input.catalog, from)?.id !== ch.to)
      throw new RangeError('AutoUp moves one plan');
    if (
      ch.kind === 'upgrade' &&
      !(Number.isInteger(ch.day) && ch.day >= 0 && ch.day < input.days)
    ) {
      throw new RangeError('upgrade day outside the period');
    }
    if (ch.kind === 'upgrade') {
      if (ch.day < day) throw new RangeError('changes out of day order');
      day = ch.day;
    }
    from = ch.to;
  }
};
