import type { HeldAddonLine } from '../../../shared/billing/rate/types.ts';
import type { Addon, PlanId } from '../../../shared/catalog/types.ts';
import { ValidationError } from '../../platform/errors.ts';
import type { ChangeContext } from './plan-change-input.ts';

export interface KeepLine {
  addonId: string;
  inUse: number;
  priceMinor: number;
  /** The add-ons that must be kept with it. */
  requires: string[];
  ticked: boolean;
}

const on = (v: unknown): boolean => v !== undefined && v !== null && v !== false && v !== 0;

/** The add-on that switches a key on (what a dependant's `requires` names). */
const parentsOf = (c: ChangeContext, addon: Addon): string[] =>
  addon.requires.flatMap((key) =>
    c.catalog.addons
      .filter((a) => a.id !== addon.id && a.grants.some((g) => g.key === key))
      .map((a) => a.id),
  );

/** What the add-on's grants amount to now and not on the target plan: 0 is nothing in use. */
function inUse(c: ChangeContext, addon: Addon, to: string): number {
  const cur = c.planValues[c.sub.plan_id] ?? {};
  const next = c.planValues[to] ?? {};
  let n = 0;
  for (const g of addon.grants) {
    const now = cur[g.key];
    const then = next[g.key];
    if ('add' in g) {
      const limit = typeof then === 'number' ? then : null;
      const used = (c.counts as Record<string, number>)[g.key] ?? 0;
      if (limit !== null && used > limit) n = Math.max(n, used - limit);
    } else if (typeof now === 'number' && typeof then === 'number') {
      if (now > then) n = Math.max(n, 1);
    } else if (on(now) && now !== then) n = Math.max(n, 1);
  }
  return n;
}

/**
 * Features in use that the lower plan sells as add-ons and the org does not hold yet. A held add-on the
 * target sells carries over by itself, so it is not offered again.
 */
export function keepLines(c: ChangeContext, to: string, ticked: readonly string[]): KeepLine[] {
  const held = new Set(c.held.map((p) => p.addon_id));
  return c.catalog.addons.flatMap((a) => {
    const price = a.plans[to as PlanId]?.priceMinor;
    const used = inUse(c, a, to);
    if (price === undefined || held.has(a.id) || used === 0) return [];
    return [
      {
        addonId: a.id,
        inUse: used,
        priceMinor: price,
        requires: parentsOf(c, a),
        ticked: ticked.includes(a.id),
      },
    ];
  });
}

/** A dependant needs its parent kept, held already, or included in the target plan. */
export function checkKeep(c: ChangeContext, to: string, keep: readonly KeepLine[]): void {
  const ticked = new Set(keep.filter((k) => k.ticked).map((k) => k.addonId));
  const held = new Set(c.held.map((p) => p.addon_id));
  const issues = keep.flatMap((k) =>
    k.ticked
      ? k.requires
          .filter((p) => !ticked.has(p) && !held.has(p))
          .filter((p) => {
            // A parent the target plan includes (or no longer sells) is not a thing to keep.
            const a = c.catalog.addons.find((x) => x.id === p);
            return a ? a.grants.some((g) => !on(c.planValues[to]?.[g.key])) : false;
          })
          .map((p) => ({ path: 'keepAddonIds', message: `${k.addonId} needs ${p}.`, code: p }))
      : [],
  );
  if (issues.length)
    throw new ValidationError(
      'Keep the add-ons these depend on, or drop them.',
      issues,
      'ADDON_REQUIRED',
    );
}

/** Ids that are not on offer are a mistake in the request. */
export function checkKnown(keep: readonly KeepLine[], ids: readonly string[]): void {
  const offered = new Set(keep.map((k) => k.addonId));
  const bad = ids.filter((id) => !offered.has(id));
  if (bad.length)
    throw new ValidationError(
      'Some add-ons cannot be kept on this plan.',
      bad.map((id) => ({ path: 'keepAddonIds', message: `${id} is not offered here.` })),
      'ADDON_NOT_KEEPABLE',
    );
}

/** What the downgrade holds: the add-ons the target still sells, then the ones kept. */
export function downgradeHoldings(
  c: ChangeContext,
  to: string,
  keep: readonly KeepLine[],
): HeldAddonLine[] {
  const sells = (id: string) =>
    c.catalog.addons.find((a) => a.id === id)?.plans[to as PlanId] !== undefined;
  return [
    ...c.held
      .filter((p) => sells(p.addon_id))
      .map((p) => ({ id: p.addon_id, quantity: p.quantity })),
    ...keep.filter((k) => k.ticked).map((k) => ({ id: k.addonId, quantity: 1 })),
  ];
}
