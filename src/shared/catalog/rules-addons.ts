import {
  addonCostOn,
  atOrAbove,
  includedOnPlan,
  isSelfServe,
  keyIncludedOn,
  ladderPlans,
  nextPlan,
  planOf,
} from './offers.ts';
import type { Addon, Catalog, PlanId } from './types.ts';

type Rule = (c: Catalog) => string[];

const offeredPlans = (c: Catalog, a: Addon): PlanId[] =>
  c.plans.filter((p) => a.plans[p.id]).map((p) => p.id);

export const addonPriceNeverRises: Rule = (c) =>
  c.addons.flatMap((a) => {
    const out: string[] = [];
    let prev: { id: PlanId; minor: number } | null = null;
    for (const p of ladderPlans(c)) {
      const minor = a.plans[p.id]?.priceMinor;
      if (minor === undefined) continue;
      if (prev && minor > prev.minor) out.push(`${a.id} costs more on ${p.id} than on ${prev.id}`);
      prev = { id: p.id, minor };
    }
    return out;
  });

export const addonRequiresMet: Rule = (c) =>
  c.addons.flatMap((a) =>
    offeredPlans(c, a).flatMap((id) =>
      a.requires
        .filter(
          (key) =>
            !keyIncludedOn(c, id, key) &&
            !c.addons.some((o) => o.plans[id] && o.grants.some((g) => g.key === key)),
        )
        .map((key) => `${a.id} on ${id} needs ${key}, which nothing there gives`),
    ),
  );

export const notSoldWhereIncluded: Rule = (c) =>
  c.addons.flatMap((a) =>
    a.includedFrom === null
      ? []
      : offeredPlans(c, a)
          .filter((id) => atOrAbove(c, id, a.includedFrom as PlanId))
          .map((id) => `${a.id} is offered on ${id}, which includes it`),
  );

export const scanAddonsEveryPlanBelow: Rule = (c) =>
  c.addons.flatMap((a) => {
    const from = a.includedFrom;
    if (from === null || !a.grants.some((g) => g.key.startsWith('scanning.'))) return [];
    return c.plans
      .filter(
        (p) =>
          isSelfServe(p) &&
          (p.monthlyMinor ?? 0) > 0 &&
          (p.rank ?? 0) < (planOf(c, from)?.rank ?? 0) &&
          !a.plans[p.id],
      )
      .map((p) => `${a.id} is not offered on ${p.id}, below ${from}`);
  });

export const addonsMapUp: Rule = (c) =>
  c.addons.flatMap((a) =>
    offeredPlans(c, a).flatMap((id) => {
      const next = nextPlan(c, id);
      if (!next) return [];
      return includedOnPlan(c, id, next.id, a) || addonCostOn(c, id, next.id, a) !== null
        ? []
        : [`${a.id} on ${id} has no match on ${next.id}`];
    }),
  );
