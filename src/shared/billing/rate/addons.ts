import { addonAnnualMinor, addonCostOn, type HeldAddon } from '../../catalog/offers.ts';
import type { Addon, PlanId } from '../../catalog/types.ts';
import { feeMinor, prorate } from './money.ts';
import { term } from './terms.ts';
import type { HeldAddonLine, PlanChange, RateInput, RateLine } from './types.ts';

/** Add-ons that map together (D4): packs of one key, or one add-on on its own. */
export interface AddonGroup {
  key: string;
  /** Stands for the group in `addonCostOn`. */
  addon: Addon;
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

const pctFor = (a: Addon, pct: number): number => (a.discountable ? pct : 0);

const groupKey = (a: Addon): string => {
  const g = a.kind === 'pack' ? a.grants.find((x) => 'add' in x) : undefined;
  return g ? `key:${g.key}` : `id:${a.id}`;
};

const heldOf = (input: RateInput): HeldAddon[] =>
  (input.addons ?? []).map(({ id, quantity }) => ({ id, quantity }));

/** The quantity billed: an overlay's included add-ons are free up to their quantity. */
const billedQty = (input: RateInput, h: HeldAddonLine): number => {
  const free = input.overlay?.includedAddons.find((x) => x.addonId === h.id)?.quantity ?? 0;
  return Math.max(h.quantity - free, 0);
};

/** One add-on's fee for this period, as billed in advance; null when the plan does not price it. */
const feeOf = (input: RateInput, h: HeldAddonLine, pct: number): number | null => {
  const a = addonOf(input, h.id);
  const unit = a.plans[input.plan]?.priceMinor;
  if (unit === undefined) return null;
  const list = unit * billedQty(input, h);
  if (input.interval === 'month') {
    return feeMinor(list, pctFor(a, pct), input.days - (h.fromDay ?? 0), input.days);
  }
  const t = term(input);
  if (h.fromDay !== undefined) {
    return prorate(addonAnnualMinor(list), Math.max(t.daysLeft - h.fromDay, 0), t.days);
  }
  return t.starts ? addonAnnualMinor(list) : 0;
};

const checkHeld = (input: RateInput, h: HeldAddonLine): void => {
  if (!Number.isSafeInteger(h.quantity) || h.quantity < 1) throw new RangeError(`quantity ${h.id}`);
  const day = h.fromDay;
  if (day !== undefined && !(Number.isInteger(day) && day >= 0 && day < input.days)) {
    throw new RangeError(`add-on ${h.id} bought outside the period`);
  }
};

/** The starting plan's add-on fees (D2, advance), and the held add-ons an overlay neither includes nor prices. */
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
    if (amountMinor === null) {
      if (!input.overlay) throw new RangeError(`add-on ${h.id} is not sold on ${input.plan}`);
      unpriced.push(h.id);
      continue;
    }
    if (amountMinor === 0) continue;
    lines.push({
      kind: 'addon',
      amountMinor,
      timing: 'advance',
      plan: input.plan,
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
    const key = groupKey(a);
    const unit = a.plans[input.plan]?.priceMinor ?? 0;
    const g = groups.get(key) ?? {
      key,
      addon: a,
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
  addonCostOn(input.catalog, input.plan, to, g.addon, heldOf(input));

const line = (
  kind: 'addon_included' | 'addon_mapped',
  amountMinor: number,
  g: AddonGroup,
  from: PlanId,
  to: PlanId,
): RateLine => ({ kind, amountMinor, timing: 'arrears', addonId: g.addon.id, plan: from, to });

/**
 * Add-on lines for one change; updates `groups`.
 * A chosen upgrade credits what the new plan includes for the remaining local days (D3, D4); the rest carries on.
 * An AutoUp move settles each group for the whole period (rule 2a): included ones are credited what they billed,
 * mapped ones are re-billed at the new price as one difference line.
 */
export const addonMoveLines = (
  input: RateInput,
  pct: number,
  groups: AddonGroup[],
  from: PlanId,
  ch: PlanChange,
): RateLine[] => {
  const out: RateLine[] = [];
  const annual = input.interval === 'year' ? term(input) : null;
  for (const g of groups) {
    if (g.listMinor === 0) continue;
    const cost = costOn(input, g, ch.to);
    const gp = pctFor(g.addon, pct);
    if (ch.kind === 'upgrade') {
      if (cost !== 0) continue;
      const credit = annual
        ? prorate(
            addonAnnualMinor(g.listMinor),
            Math.max(annual.daysLeft - Math.max(ch.day, g.fromDay), 0),
            annual.days,
          )
        : feeMinor(g.listMinor, gp, input.days - Math.max(ch.day, g.fromDay), input.days);
      g.listMinor = 0;
      g.billedMinor -= credit;
      if (credit) out.push(line('addon_included', -credit, g, from, ch.to));
      continue;
    }
    if (cost === null || cost === g.listMinor) continue;
    let amountMinor: number;
    if (annual) {
      const share = Math.max(annual.daysLeft - g.fromDay, 0);
      amountMinor = prorate(addonAnnualMinor(cost - g.listMinor), share, annual.days);
    } else {
      const billed = feeMinor(cost, gp, input.days - g.fromDay, input.days);
      amountMinor = billed - g.billedMinor;
      g.billedMinor = billed;
    }
    g.listMinor = cost;
    if (amountMinor) {
      out.push(line(cost === 0 ? 'addon_included' : 'addon_mapped', amountMinor, g, from, ch.to));
    }
  }
  return out;
};
