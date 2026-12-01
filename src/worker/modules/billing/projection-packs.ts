import { z } from 'zod';
import type { ServiceContext } from '../../platform/service-context.ts';
import { standingPacks } from './repo-projection.ts';

/** A grant a source wants on an org. `requires` are entitlement keys that must be on in the projected values. */
export interface ProjectedGrant {
  key: string;
  kind: 'add' | 'raise';
  /** JSON text. */
  value: string;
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
  ranks: ReadonlyMap<string, number>,
): Promise<ProjectedGrant[]> {
  const out: ProjectedGrant[] = [];
  for (const p of await standingPacks(ctx.env.DB, orgId, now)) {
    const effects = Effects.safeParse(safeJson(p.grants));
    const requires = Requires.safeParse(safeJson(p.requires));
    if (!effects.success || !requires.success) {
      ctx.log.error('billing.projection_bad_addon', { orgId, code: 'BILLING_ADDON_INVALID' });
      continue;
    }
    out.push(
      ...effectGrants(ctx, orgId, ranks, effects.data, {
        quantity: p.quantity,
        sourceId: p.id,
        expiresAt: p.ends_at,
        requires: requires.data,
      }),
    );
  }
  return out;
}

type Effect = z.infer<typeof Effects>[number];

/** The grants one add-on's effects project: `add` counts per unit, `set` raises (a bad value is logged and skipped). */
export function effectGrants(
  ctx: ServiceContext,
  orgId: string,
  ranks: ReadonlyMap<string, number>,
  effects: readonly Effect[],
  src: {
    quantity: number;
    sourceId: string;
    expiresAt: number | null;
    requires: readonly string[];
  },
): ProjectedGrant[] {
  const out: ProjectedGrant[] = [];
  for (const e of effects) {
    if (e.add !== undefined)
      out.push({
        key: e.key,
        kind: 'add',
        value: String(e.add * src.quantity),
        sourceId: src.sourceId,
        expiresAt: src.expiresAt,
        requires: src.requires,
      });
    else if (e.set !== undefined) {
      const value = JSON.stringify(e.set);
      // A ranked key takes a listed value; a limit key (no ranks) takes a whole number.
      const ranked = [...ranks.keys()].some((k) => k.startsWith(`${e.key}\u0000`));
      if (ranked ? !ranks.has(`${e.key}\u0000${value}`) : !Number.isInteger(e.set)) {
        ctx.log.error('billing.projection_bad_addon', { orgId, code: 'BILLING_ADDON_INVALID' });
        continue;
      }
      out.push({
        key: e.key,
        kind: 'raise',
        value,
        sourceId: src.sourceId,
        expiresAt: src.expiresAt,
        requires: src.requires,
      });
    }
  }
  return out;
}

export const parseEffects = (text: string) => Effects.safeParse(safeJson(text));
export const parseRequires = (text: string) => Requires.safeParse(safeJson(text));

function safeJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}
