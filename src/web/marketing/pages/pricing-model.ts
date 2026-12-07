import type { z } from 'zod';
import { formatCell, formatMinor } from '@/shared/catalog/format.ts';
import type { Catalog, CatalogPlan, Cell, LadderPlanId, PlanId } from '@/shared/catalog/types.ts';
import { LADDER } from '@/shared/catalog/types.ts';
import type { PublicCatalogSchema } from '@/shared/contracts/catalog.ts';

/** `GET /api/v1/catalog`, plus the AutoUp switch once the API sends it. */
export type PricingCatalog = z.infer<typeof PublicCatalogSchema> & {
  switches?: { autoUp?: { on: boolean; listed: boolean; plans: readonly string[] } };
};

export const SLUG: Record<LadderPlanId, string> = {
  trial: 'stub',
  starter: 'admit-one',
  standard: 'season-pass',
  business: 'backstage',
  premium: 'all-access',
  enterprise: 'enterprise',
};

/** The inverse of `SLUG`: the plan a `/access?plan=` link names, or undefined for an unknown slug. */
export const PLAN_OF_SLUG: Record<string, LadderPlanId> = Object.fromEntries(
  LADDER.map((id) => [SLUG[id], id]),
);

export const esc = (s: string): string =>
  s.replace(
    /[&<>"']/g,
    (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c] ?? c,
  );

/** The rater's catalog from the public one: what is private is filled with inert values. */
export const toCatalog = (p: PricingCatalog): Catalog => {
  const au = p.switches?.autoUp;
  return {
    ...(p as unknown as Catalog),
    plans: p.plans.map((x) => ({ ...x, quoteFloorMinor: null })) as unknown as CatalogPlan[],
    switches: {
      allAccessUptime: { on: false, uptimePct: 99.5, credits: [] },
      autoUp: {
        on: au?.on ?? false,
        listed: au?.listed ?? false,
        plans: (au?.plans ?? []) as PlanId[],
      },
    },
  };
};

export const autoUpListed = (p: PricingCatalog): boolean => {
  const a = p.switches?.autoUp;
  return Boolean(a?.on && a.listed);
};

export const ladder = (c: Catalog): CatalogPlan[] =>
  LADDER.map((id) => c.plans.find((p) => p.id === id)).filter((p): p is CatalogPlan => !!p);

export const accessHref = (id: LadderPlanId): string => `/access?plan=${SLUG[id]}`;

/** A cell's words. An add-on already shown higher in the same group reads "Same $29 add-on". */
export const cellTexts = (c: Catalog, rows: Catalog['rows']): string[][] => {
  const seen = new Map<string, Set<string>>();
  return rows.map((r) =>
    LADDER.map((id) => {
      const cell = r.cells[id] as Cell | undefined;
      if (!cell) return '';
      if (cell.kind === 'addon' && !cell.base) {
        const key = `${r.group}:${id}`;
        const s = seen.get(key) ?? new Set<string>();
        seen.set(key, s);
        const price = c.addons.find((a) => a.id === cell.addonId)?.plans[id]?.priceMinor;
        if (s.has(cell.addonId) && price !== undefined) return `Same ${formatMinor(price)} add-on`;
        s.add(cell.addonId);
      }
      return formatCell(c, id, cell);
    }),
  );
};
