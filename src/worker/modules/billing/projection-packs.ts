import { z } from 'zod';
import type { ServiceContext } from '../../platform/service-context.ts';
import { standingPacks } from './repo-projection.ts';

/** A grant a source wants on an org. `requires` are entitlement keys that must be on in the projected values. */
export interface ProjectedGrant {
  key: string;
  kind: 'add' | 'raise';
  /** JSON text. */
  value: string;
  rank: number;
  sourceId: string;
  expiresAt: number | null;
  requires: readonly string[];
}

const Effects = z.array(
  z.object({ key: z.string(), add: z.number().int().optional(), set: z.unknown().optional() }),
);
const Requires = z.array(z.string());

/** What a purchase adds, from the grants its add-on declared in the version bought: `add` counts per unit, `set` raises. */
export async function packGrants(
  ctx: ServiceContext,
  orgId: string,
  now: number,
  rankOf: (key: string, value: string) => number | undefined,
): Promise<ProjectedGrant[]> {
  const out: ProjectedGrant[] = [];
  for (const p of await standingPacks(ctx.env.DB, orgId, now)) {
    const effects = Effects.safeParse(safeJson(p.grants));
    const requires = Requires.safeParse(safeJson(p.requires));
    if (!effects.success || !requires.success) {
      ctx.log.error('billing.projection_bad_addon', { orgId, code: 'BILLING_ADDON_INVALID' });
      continue;
    }
    for (const e of effects.data) {
      if (e.add !== undefined)
        out.push({
          key: e.key,
          kind: 'add',
          value: String(e.add * p.quantity),
          rank: 0,
          sourceId: p.id,
          expiresAt: p.ends_at,
          requires: requires.data,
        });
      else if (e.set !== undefined) {
        const value = JSON.stringify(e.set);
        const rank = rankOf(e.key, value);
        if (rank === undefined) {
          ctx.log.error('billing.projection_bad_addon', { orgId, code: 'BILLING_ADDON_INVALID' });
          continue;
        }
        out.push({
          key: e.key,
          kind: 'raise',
          value,
          rank,
          sourceId: p.id,
          expiresAt: p.ends_at,
          requires: requires.data,
        });
      }
    }
  }
  return out;
}

function safeJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}
