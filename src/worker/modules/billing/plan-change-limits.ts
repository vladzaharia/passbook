import type { ChangePreview } from '../../../shared/billing/preview/change.ts';
import type { PlanId } from '../../../shared/catalog/types.ts';
import {
  PLAN_SWITCH_COPY as COPY,
  planSwitchFill as fill,
  PLAN_LISTED,
} from '../../../shared/copy/plan-switch.ts';
import { ConflictError } from '../../platform/errors.ts';
import type { KeepLine } from './plan-change-addons.ts';
import type { ChangeContext } from './plan-change-input.ts';
import { objectsOf } from './repo-plan-change.ts';
import { managedObjects } from './repo-plan-change-managed.ts';

/** Most objects named in a refusal. */
const LISTED = PLAN_LISTED;

/** Counts and limits for the preview: the target's limits, raised by the add-ons that stay. */
export function limitFacts(
  c: ChangeContext,
  to: string,
  keep: readonly KeepLine[],
  addons: ChangeContext['catalog']['addons'],
) {
  const counts = c.counts as Record<string, number>;
  const limits: Record<string, number | null> = {};
  for (const key of Object.keys(counts)) {
    const v = c.planValues[to]?.[key];
    if (typeof v === 'number') limits[key] = v;
    else if (v === null) limits[key] = null;
  }
  for (const k of keep.filter((x) => x.ticked)) {
    const a = addons.find((x) => x.id === k.addonId);
    for (const g of a?.grants ?? [])
      if ('add' in g && typeof limits[g.key] === 'number')
        limits[g.key] = (limits[g.key] as number) + g.add * k.quantity;
  }
  // A held add-on the target still sells carries over with its quantity.
  for (const p of c.held) {
    const a = addons.find((x) => x.id === p.addon_id);
    if (a?.plans[to as PlanId] === undefined) continue;
    for (const g of a.grants)
      if ('add' in g && typeof limits[g.key] === 'number')
        limits[g.key] = (limits[g.key] as number) + g.add * p.quantity;
  }
  return { counts, limits };
}

/** Over-limit entries once the held add-ons in `removed` stop: the plan's limits plus what stays. */
export function overAfterRemoval(
  c: ChangeContext,
  removed: readonly string[],
): ChangePreview['overLimit'] {
  const counts = c.counts as Record<string, number>;
  return Object.entries(counts).flatMap(([key, count]) => {
    const base = c.planValues[c.sub.plan_id]?.[key];
    if (typeof base !== 'number') return [];
    let limit = base;
    for (const p of c.held) {
      if (removed.includes(p.id) || p.ends_at !== null) continue; // an ending pack no longer raises the limit
      const a = c.catalog.addons.find((x) => x.id === p.addon_id);
      for (const g of a?.grants ?? []) if (g.key === key && 'add' in g) limit += g.add * p.quantity;
    }
    return count > limit ? [{ key, count, limit }] : [];
  });
}

/** A downgrade into limits the org is over is refused, with the objects to archive or remove. */
export async function refuseOverLimit(
  db: D1Database,
  c: ChangeContext,
  to: string,
  over: ChangePreview['overLimit'],
): Promise<void> {
  const first = over[0];
  if (!first) return;
  let more = 0;
  const issues = (
    await Promise.all(
      over.map(async (o) => {
        if (o.key !== 'identity.managed') {
          return (await objectsOf(db, c.orgId, o.key, LISTED)).map((x) => ({
            path: `${o.key}/${x.id}`,
            message: x.name,
            code: o.key,
          }));
        }
        const { objects, held } = await managedObjects(db, c.orgId, LISTED);
        more += Math.max(0, held.apple + held.google + held.brands - objects.length);
        return objects.map((x) => ({
          path: `${o.key}/${x.id}`,
          message: x.ref ? `${x.brand}: ${x.ref}` : x.brand,
          code: x.kind,
        }));
      }),
    )
  ).flat();
  const stub = to === 'trial' && over.some((o) => o.key === 'passes.live');
  throw new ConflictError(
    stub
      ? 'Stub holds fewer live passes. Remove passes first.'
      : `The new plan holds fewer than you have. Remove or archive the ones listed${more ? `, ${fill(COPY.ids.more, { n: more })}` : ''}.`,
    stub ? 'STUB_TOO_MANY_LIVE' : 'OVER_NEW_LIMIT',
    { limit: first.limit, used: first.count, need: first.count, feature: first.key, issues },
  );
}
