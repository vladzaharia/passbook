import { addonAnnualMinor, addonCostOn, type HeldAddon } from '../../catalog/offers.ts';
import type { Addon, PlanId } from '../../catalog/types.ts';
import { feeMinor, prorate } from './money.ts';
import { changesOf, planTerms, term } from './terms.ts';
import type { HeldAddonLine, PlanChange, RateInput, RateLine } from './types.ts';

/** Add-ons that map together (D4): packs of one key, or one add-on on its own, bought on one plan. */
export interface AddonGroup {
  key: string;
  /** Stands for the group in `addonCostOn`. */
  addon: Addon;
  /** The plan it was bought on. */
  plan: PlanId;
  /** Earliest local day bought this period; 0 when held from the start. */
  fromDay: number;
  /** Monthly list price of what the group bills now. */
  listMinor: number;
  /** Monthly billing: what the group has billed this period, net of adjustments. */
  billedMinor: number;
}

const addonOf = (input: RateInput, id: string): Addon => {
  const a = input.catalog.addons.find((x) => x.id === id);
  if (!a) throw new RangeError(`unknown add-on ${id}`);
  return a;
};

const pctFor = (input: RateInput, a: Addon, pct: number): number => {
  const on: boolean = input.catalog.terms.discountClass.onAddons;
  return on && a.discountable ? pct : 0;
};

const groupKey = (a: Addon): string => {
  const g = a.kind === 'pack' ? a.grants.find((x) => 'add' in x) : undefined;
  return g ? `key:${g.key}` : `id:${a.id}`;
};

const boughtOn = (input: RateInput, h: HeldAddonLine): PlanId => h.plan ?? input.plan;

const rankOf = (input: RateInput, id: PlanId): number => planTerms(input, id).rank ?? -1;

const heldOf = (input: RateInput): HeldAddon[] =>
  (input.addons ?? []).map(({ id, quantity }) => ({ id, quantity }));

/** The quantity billed: an overlay's included add-ons are free up to their quantity. */
const billedQty = (input: RateInput, h: HeldAddonLine): number => {
  const free = input.overlay?.includedAddons.find((x) => x.addonId === h.id)?.quantity ?? 0;
  return Math.max(h.quantity - free, 0);
};

/** One add-on's fee for this period, as billed in advance; null when its plan does not price it. */
const feeOf = (input: RateInput, h: HeldAddonLine, pct: number): number | null => {
  const a = addonOf(input, h.id);
  const unit = a.plans[boughtOn(input, h)]?.priceMinor;
  if (unit === undefined) return null;
  const list = unit * billedQty(input, h);
  if (input.interval === 'month') {
    return feeMinor(list, pctFor(input, a, pct), input.days - (h.fromDay ?? 0), input.days);
  }
  const t = term(input);
  const p = pctFor(input, a, pct);
  if (h.fromDay !== undefined) {
    return feeMinor(addonAnnualMinor(list), p, Math.max(t.daysLeft - h.fromDay, 0), t.days);
  }
  return t.starts ? feeMinor(addonAnnualMinor(list), p) : 0;
};

const checkHeld = (input: RateInput, h: HeldAddonLine): void => {
  if (!Number.isSafeInteger(h.quantity) || h.quantity < 1) throw new RangeError(`quantity ${h.id}`);
  const day = h.fromDay;
  if (day !== undefined && !(Number.isInteger(day) && day >= 0 && day < input.days)) {
    throw new RangeError(`add-on ${h.id} bought outside the period`);
  }
  if (h.plan === undefined || h.plan === input.plan) return;
  const ch = changesOf(input).find((c) => c.to === h.plan);
  if (!ch || (ch.kind === 'upgrade' && (day === undefined || day < ch.day))) {
    throw new RangeError(`add-on ${h.id} bought on ${h.plan} before the period reached it`);
  }
};

/** The add-on fees (D2, advance), and the held add-ons an overlay neither includes nor prices. */
export const addonFeeLines = (
  input: RateInput,
  pct: number,
): { lines: RateLine[]; unpriced: string[] } => {
  const lines: RateLine[] = [];
  const unpriced: string[] = [];
  for (const h of input.addons ?? []) {
    checkHeld(input, h);
    if (billedQty(input, h) === 0) continue;
    const amountMinor = feeOf(input, h, pct);
    const plan = boughtOn(input, h);
    if (amountMinor === null) {
      if (!input.overlay) throw new RangeError(`add-on ${h.id} is not sold on ${plan}`);
      unpriced.push(h.id);
      continue;
    }
    if (amountMinor === 0) continue;
    lines.push({
      kind: 'addon',
      amountMinor,
      timing: 'advance',
      plan,
      addonId: h.id,
      quantity: h.quantity,
    });
  }
  return { lines, unpriced };
};

/** The held add-ons as D4 groups, with what each billed this period. */
export const addonGroups = (input: RateInput, pct: number): AddonGroup[] => {
  const groups = new Map<string, AddonGroup>();
  for (const h of input.addons ?? []) {
    const a = addonOf(input, h.id);
    const plan = boughtOn(input, h);
    const key = `${plan}|${groupKey(a)}`;
    const unit = a.plans[plan]?.priceMinor ?? 0;
    const g = groups.get(key) ?? {
      key,
      addon: a,
      plan,
      fromDay: h.fromDay ?? 0,
      listMinor: 0,
      billedMinor: 0,
    };
    g.fromDay = Math.min(g.fromDay, h.fromDay ?? 0);
    g.listMinor += unit * h.quantity;
    g.billedMinor += input.interval === 'month' ? (feeOf(input, h, pct) ?? 0) : 0;
    groups.set(key, g);
  }
  return [...groups.values()];
};

/** What keeps the group's values on `to`, per month (D4); null when nothing there does. */
export const costOn = (input: RateInput, g: AddonGroup, to: PlanId): number | null =>
  addonCostOn(input.catalog, g.plan, to, g.addon, heldOf(input));

const line = (
  kind: 'addon_included' | 'addon_mapped',
  amountMinor: number,
  g: AddonGroup,
  from: PlanId,
  to: PlanId,
): RateLine => ({ kind, amountMinor, timing: 'arrears', addonId: g.addon.id, plan: from, to });

const kindOf = (cost: number) => (cost === 0 ? 'addon_included' : 'addon_mapped');

/**
 * Add-on lines for one change; updates `groups`. Groups bought on a later plan of the path are left alone.
 * A chosen upgrade credits what the new plan includes for the remaining local days (D3, D4); the rest carries on.
 * An AutoUp move settles each group for the whole period (rule 2a): included ones are credited what they billed,
 * mapped ones are re-billed at the new price as one difference line. Annual: the share past this period goes to
 * `future`, which rule 2a's comparison leaves out.
 */
export const addonMoveLines = (
  input: RateInput,
  pct: number,
  groups: AddonGroup[],
  from: PlanId,
  ch: PlanChange,
  future: RateLine[] = [],
): RateLine[] => {
  const out: RateLine[] = [];
  const annual = input.interval === 'year' ? term(input) : null;
  for (const g of groups) {
    if (g.listMinor === 0 || rankOf(input, g.plan) > rankOf(input, from)) continue;
    const cost = costOn(input, g, ch.to);
    const gp = pctFor(input, g.addon, pct);
    if (ch.kind === 'upgrade') {
      if (cost !== 0) continue;
      const start = Math.max(ch.day, g.fromDay);
      const credit = annual
        ? prorate(addonAnnualMinor(g.listMinor), Math.max(annual.daysLeft - start, 0), annual.days)
        : feeMinor(g.listMinor, gp, input.days - start, input.days);
      g.listMinor = 0;
      g.billedMinor -= credit;
      if (credit) out.push(line('addon_included', -credit, g, from, ch.to));
      continue;
    }
    if (cost === null || cost === g.listMinor) continue;
    if (annual) {
      const diff = addonAnnualMinor(cost - g.listMinor);
      const end = Math.min(input.days, annual.daysLeft);
      const now = prorate(diff, Math.max(end - g.fromDay, 0), annual.days);
      const later = prorate(
        diff,
        Math.max(annual.daysLeft - Math.max(end, g.fromDay), 0),
        annual.days,
      );
      if (now) out.push(line(kindOf(cost), now, g, from, ch.to));
      if (later) future.push(line(kindOf(cost), later, g, from, ch.to));
    } else {
      const billed = feeMinor(cost, gp, input.days - g.fromDay, input.days);
      const amountMinor = billed - g.billedMinor;
      g.billedMinor = billed;
      if (amountMinor) out.push(line(kindOf(cost), amountMinor, g, from, ch.to));
    }
    g.listMinor = cost;
  }
  return out;
};
