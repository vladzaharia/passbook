import { ENTITLEMENTS, type EntitlementKey } from '../contracts/entitlements/registry.ts';
import type { Addon, Catalog, CatalogPlan, PlanId } from './types.ts';

export const planOf = (c: Catalog, id: PlanId): CatalogPlan | undefined =>
  c.plans.find((p) => p.id === id);

export const ladderPlans = (c: Catalog): CatalogPlan[] =>
  c.plans
    .filter((p): p is CatalogPlan & { rank: number } => p.rank !== null)
    .sort((a, b) => a.rank - b.rank);

export const isSelfServe = (p: CatalogPlan): boolean => p.billable && p.sellable && !p.quoted;

export const above = (c: Catalog, id: PlanId): CatalogPlan | null => {
  const rank = planOf(c, id)?.rank;
  if (rank === null || rank === undefined) return null;
  return ladderPlans(c).find((p) => (p.rank ?? -1) > rank) ?? null;
};

/** The plan one step up, when it is bought without a quote. */
export const nextPlan = (c: Catalog, id: PlanId): CatalogPlan | null => {
  const next = above(c, id);
  return next && isSelfServe(next) ? next : null;
};

/** Annual price of an add-on: 10 times the monthly price. */
export const addonAnnualMinor = (monthlyMinor: number): number => monthlyMinor * 10;

const rankOf = (c: Catalog, id: PlanId): number => planOf(c, id)?.rank ?? Number.POSITIVE_INFINITY;

/** True when `plan` is `from` or above it on the ladder. */
export const atOrAbove = (c: Catalog, plan: PlanId, from: PlanId): boolean =>
  rankOf(c, plan) >= rankOf(c, from);

export interface HeldAddon {
  id: string;
  quantity: number;
}

const presetLimit = (plan: PlanId, key: string): number | null | undefined => {
  const def = ENTITLEMENTS[key as EntitlementKey];
  if (def?.kind !== 'limit') return undefined;
  return def.presets[plan];
};

const packAdd = (a: Addon): { key: string; add: number } | null => {
  const g = a.kind === 'pack' ? a.grants.find((x) => 'add' in x) : undefined;
  return g && 'add' in g ? { key: g.key, add: g.add } : null;
};

/** The org's effective value of `key` on `plan`: the plan's allowance plus held packs times units. Null is no limit. */
export const effectiveValue = (
  c: Catalog,
  plan: PlanId,
  key: string,
  held: readonly HeldAddon[],
): number | null => {
  const base = presetLimit(plan, key);
  if (base === null) return null;
  return held.reduce((sum, h) => {
    const p = packAdd(c.addons.find((x) => x.id === h.id) ?? NONE);
    return p?.key === key ? sum + p.add * h.quantity : sum;
  }, base ?? 0);
};

const NONE: Addon = {
  id: '',
  name: '',
  kind: 'feature',
  grants: [],
  includedFrom: null,
  requires: [],
  discountable: false,
  sellable: false,
  listed: false,
  perUnit: false,
  iconKey: '',
  plans: {},
};

const withHeld = (a: Addon, held?: readonly HeldAddon[]): readonly HeldAddon[] =>
  held ?? [{ id: a.id, quantity: 1 }];

/** D4: a pack is included on `to` when that plan's allowance meets the org's effective value on `from`. */
const packIncluded = (
  c: Catalog,
  from: PlanId,
  to: PlanId,
  a: Addon,
  held: readonly HeldAddon[],
): boolean => {
  const p = packAdd(a);
  if (!p) return false;
  const target = presetLimit(to, p.key);
  if (target === undefined) return false;
  const have = effectiveValue(c, from, p.key, held);
  return target === null || (have !== null && target >= have);
};

/**
 * Whether `to` includes what the add-on grants (D4, C14). A pack counts when the plan's allowance meets the org's
 * effective value on `from` (its plan allowance plus `held` packs times units; default one of `a`).
 */
export const includedOnPlan = (
  c: Catalog,
  from: PlanId,
  to: PlanId,
  a: Addon,
  held?: readonly HeldAddon[],
): boolean =>
  a.includedFrom !== null
    ? atOrAbove(c, to, a.includedFrom)
    : packIncluded(c, from, to, a, withHeld(a, held));

/** Whether an add-on's grant of `key` is included by the plan itself. */
export const keyIncludedOn = (c: Catalog, plan: PlanId, key: string): boolean =>
  c.addons.some(
    (a) =>
      a.includedFrom !== null &&
      a.grants.some((g) => g.key === key) &&
      atOrAbove(c, plan, a.includedFrom),
  );

export interface AddonOffer {
  addon: Addon;
  /** Add-ons that must be bought with it on this plan. */
  needs: Addon[];
  /** The add-on and its needs, per month. */
  totalMinor: number;
}

/** The add-on that grants `key` on `plan`, with the add-ons it needs there and their total. */
export const addonsFor = (c: Catalog, plan: PlanId, key: string, depth = 0): AddonOffer | null => {
  if (depth > 4) return null;
  const candidates = c.addons
    .filter((a) => a.plans[plan] && a.grants.some((g) => g.key === key))
    .flatMap((addon) => {
      const needs: Addon[] = [];
      for (const need of addon.requires) {
        if (keyIncludedOn(c, plan, need)) continue;
        const sub = addonsFor(c, plan, need, depth + 1);
        if (!sub) return [];
        needs.push(sub.addon, ...sub.needs);
      }
      const totalMinor = [addon, ...needs].reduce(
        (n, a) => n + (a.plans[plan]?.priceMinor ?? 0),
        0,
      );
      return [{ addon, needs, totalMinor }];
    });
  return candidates.sort((x, y) => x.totalMinor - y.totalMinor)[0] ?? null;
};

/** Fewest packs (by cost) on `to` that add at least `need`, or null when none is sold there. */
const packsCost = (sizes: readonly { add: number; fee: number }[], need: number): number | null => {
  if (need <= 0) return 0;
  const [p, ...rest] = [...sizes].sort((x, y) => y.add - x.add);
  if (!p) return null;
  const whole = Math.ceil(need / p.add) * p.fee;
  const n = Math.floor(need / p.add);
  const tail = rest.length ? packsCost(rest, need - n * p.add) : null;
  return tail === null ? whole : Math.min(whole, n * p.fee + tail);
};

const shortfallCost = (
  c: Catalog,
  from: PlanId,
  to: PlanId,
  key: string,
  held: readonly HeldAddon[],
): number | null => {
  const have = effectiveValue(c, from, key, held);
  const target = presetLimit(to, key);
  if (target === undefined || have === null) return null;
  if (target === null) return 0;
  const sizes = c.addons.flatMap((x) => {
    const p = packAdd(x);
    const fee = x.plans[to]?.priceMinor;
    return p?.key === key && fee !== undefined ? [{ add: p.add, fee }] : [];
  });
  return packsCost(sizes, have - target);
};

/** The monthly fee of what keeps an add-on's value on `to`: nothing when included, else its offer or the fewest packs of its key. */
export const addonCostOn = (
  c: Catalog,
  from: PlanId,
  to: PlanId,
  a: Addon,
  held?: readonly HeldAddon[],
): number | null => {
  const h = withHeld(a, held);
  if (includedOnPlan(c, from, to, a, h)) return 0;
  const pack = packAdd(a);
  if (pack) return shortfallCost(c, from, to, pack.key, h);
  const own = a.plans[to]?.priceMinor;
  if (own !== undefined) return own * (h.find((x) => x.id === a.id)?.quantity ?? 1);
  const keys = a.grants.map((g) => g.key);
  const packs = c.addons
    .filter((p) => p.kind === 'pack' && p.plans[to] && p.grants.some((g) => keys.includes(g.key)))
    .map((p) => p.plans[to]?.priceMinor ?? 0);
  return packs.length ? Math.min(...packs) : null;
};

/**
 * The add-on saving of a move one plan up (12-autoup.md): the monthly fees of the held add-ons on `from`
 * minus the fees of what the next plan still needs. Packs of one key map together (D4). Not clamped at zero.
 * Held add-ons the plan does not offer count nothing.
 */
export const addonSaving = (c: Catalog, from: PlanId, held: readonly HeldAddon[]): number => {
  const next = nextPlan(c, from);
  if (!next) return 0;
  const doneKeys = new Set<string>();
  return held.reduce((sum, h) => {
    const a = c.addons.find((x) => x.id === h.id);
    const unit = a?.plans[from]?.priceMinor;
    if (!a || unit === undefined) return sum;
    const pack = packAdd(a);
    if (pack) {
      if (doneKeys.has(pack.key)) return sum;
      doneKeys.add(pack.key);
      const mine = held.filter(
        (x) => packAdd(c.addons.find((y) => y.id === x.id) ?? NONE)?.key === pack.key,
      );
      const fees = mine.reduce(
        (n, x) =>
          n + (c.addons.find((y) => y.id === x.id)?.plans[from]?.priceMinor ?? 0) * x.quantity,
        0,
      );
      const cost = includedOnPlan(c, from, next.id, a, held)
        ? 0
        : shortfallCost(c, from, next.id, pack.key, held);
      return sum + (cost === null ? 0 : fees - cost);
    }
    const cost = addonCostOn(c, from, next.id, a, held);
    return sum + (cost === null ? 0 : unit * h.quantity - cost);
  }, 0);
};
