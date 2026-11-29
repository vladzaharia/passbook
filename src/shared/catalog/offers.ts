import { type Addon, type Catalog, type CatalogPlan, LADDER, type PlanId } from './types.ts';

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

/** A pack is included on a plan when a pricing row shows the plan with an amount that covers the pack. */
const packIncluded = (c: Catalog, plan: PlanId, a: Addon): boolean => {
  const add = a.grants.find((g) => 'add' in g)?.add;
  if (a.kind !== 'pack' || add === undefined) return false;
  const lad = LADDER as readonly PlanId[];
  if (!lad.includes(plan)) return false;
  return c.rows.some((row) => {
    if (!Object.values(row.cells).some((x) => x.kind === 'addon' && x.addonId === a.id))
      return false;
    const cell = row.cells[plan as (typeof LADDER)[number]];
    return cell.kind === 'unlimited' || (cell.kind === 'count' && cell.value >= add);
  });
};

/** Whether `plan` includes what the add-on grants, so the add-on ends there (D4, C14). */
export const includedOnPlan = (c: Catalog, plan: PlanId, a: Addon): boolean =>
  a.includedFrom !== null ? atOrAbove(c, plan, a.includedFrom) : packIncluded(c, plan, a);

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

/** The monthly fee of what keeps an add-on's value on `to`: nothing when included, else its offer or a pack of the same key. */
export const addonCostOn = (c: Catalog, to: PlanId, a: Addon): number | null => {
  if (includedOnPlan(c, to, a)) return 0;
  const own = a.plans[to]?.priceMinor;
  if (own !== undefined) return own;
  const keys = a.grants.map((g) => g.key);
  const packs = c.addons
    .filter((p) => p.kind === 'pack' && p.plans[to] && p.grants.some((g) => keys.includes(g.key)))
    .map((p) => p.plans[to]?.priceMinor ?? 0);
  return packs.length ? Math.min(...packs) : null;
};

/**
 * The add-on saving of a move one plan up (12-autoup.md): the monthly fees of the held add-ons on `from`
 * minus the fees of what the next plan still needs. Not clamped at zero. Held add-ons the plan does not offer count nothing.
 */
export const addonSaving = (c: Catalog, from: PlanId, held: readonly string[]): number => {
  const next = nextPlan(c, from);
  if (!next) return 0;
  return held.reduce((sum, id) => {
    const a = c.addons.find((x) => x.id === id);
    const fee = a?.plans[from]?.priceMinor;
    if (!a || fee === undefined) return sum;
    const cost = addonCostOn(c, next.id, a);
    return sum + (cost === null ? 0 : fee - cost);
  }, 0);
};
