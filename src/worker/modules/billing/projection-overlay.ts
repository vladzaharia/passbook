import type { ServiceContext } from '../../platform/service-context.ts';
import type { ProjectedGrant } from './projection-packs.ts';
import { activeOverlay } from './repo-overlay.ts';

/**
 * The projection source for an Enterprise overlay: each entitlement value it names is a `raise` over the
 * enterprise preset, for as long as its subscription is the active one. Once the subscription ends the overlay
 * returns nothing and the projection removes the rows. A value the registry or ranks reject was refused at
 * accept, so one that is malformed here is logged and skipped like a bad add-on.
 */
export async function overlayGrants(
  ctx: ServiceContext,
  orgId: string,
  _now: number,
  ranks: ReadonlyMap<string, number>,
): Promise<ProjectedGrant[]> {
  const row = await activeOverlay(ctx.env.DB, orgId);
  if (!row) return [];
  let values: Record<string, unknown>;
  try {
    values = JSON.parse(row.entitlement_values);
  } catch {
    ctx.log.error('billing.projection_bad_overlay', { orgId, code: 'BILLING_OVERLAY_INVALID' });
    return [];
  }
  const out: ProjectedGrant[] = [];
  for (const [key, v] of Object.entries(values)) {
    const value = JSON.stringify(v);
    const ranked = [...ranks.keys()].some((k) => k.startsWith(`${key}\u0000`));
    if (ranked ? !ranks.has(`${key}\u0000${value}`) : !Number.isInteger(v)) {
      ctx.log.error('billing.projection_bad_overlay', { orgId, code: 'BILLING_OVERLAY_INVALID' });
      continue;
    }
    out.push({
      key,
      kind: 'raise',
      value,
      sourceId: `overlay:${row.id}`,
      expiresAt: null,
      requires: [],
    });
  }
  return out;
}
