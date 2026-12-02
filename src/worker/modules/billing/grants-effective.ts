import {
  ENTITLEMENT_KEYS,
  type EntitlementKey,
  type EntitlementValue,
  entitlementDef,
  parseEntitlementValue,
} from '../../../shared/contracts/entitlements.ts';
import type { EntitlementValues } from '../../../shared/entitlement-impact.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { eventGrants } from './projection-event.ts';
import { overageGrants } from './projection-overage.ts';
import { overlayGrants } from './projection-overlay.ts';
import { type ProjectedGrant, packGrants } from './projection-packs.ts';
import { type GrantRow, storedGrants, valueRanks } from './repo-projection.ts';

type Rows = readonly Pick<GrantRow, 'key' | 'kind' | 'value' | 'expires_at' | 'held'>[];

/** The projection's sources, in order. Each returns the grants it wants now; `projection-packs.ts` is the first. */
const SOURCES = [packGrants, overageGrants, eventGrants, overlayGrants] as const;

const parse = (key: string, text: string): EntitlementValue | undefined => {
  try {
    return parseEntitlementValue(key as EntitlementKey, JSON.parse(text));
  } catch {
    return undefined;
  }
};

/**
 * The view's rule in code: a limit is the larger of its base plus the live `add` values and its live `raise`
 * values (a null base stays null); a flag or level takes the highest-ranked of its base and the live `raise`
 * values. A held row never counts. With `ignoreExpiry` a stored row counts until the projection removes it,
 * which is what the channels last saw.
 */
export function applyGrants(
  base: EntitlementValues,
  rows: Rows,
  ranks: ReadonlyMap<string, number>,
  now: number,
  ignoreExpiry = false,
): EntitlementValues {
  const out: EntitlementValues = { ...base };
  const live = rows.filter(
    (r) => r.held === 0 && (ignoreExpiry || r.expires_at === null || r.expires_at > now),
  );
  for (const key of ENTITLEMENT_KEYS) {
    const current = out[key];
    if (current === undefined) continue;
    const mine = live.filter((r) => r.key === key);
    const adds = mine.filter((r) => r.kind === 'add');
    const rankOf = (r: { value: string }) => ranks.get(`${key}\u0000${r.value}`);
    const ranked = [...ranks.keys()].some((k) => k.startsWith(`${key}\u0000`));
    if (typeof current === 'number' && !ranked) {
      // A limit: the larger of base plus the adds and the raises. A null (unlimited) base never reaches here.
      const raises = mine.filter((r) => r.kind === 'raise').map((r) => Number(r.value));
      out[key] = Math.max(
        adds.reduce((sum, r) => sum + Number(r.value), current),
        ...raises,
      );
      continue;
    }
    const baseRank = ranks.get(`${key}\u0000${JSON.stringify(current)}`) ?? -1;
    const top = mine
      .filter((r) => r.kind === 'raise' && (rankOf(r) ?? -1) > baseRank)
      .sort((a, b) => (rankOf(b) ?? -1) - (rankOf(a) ?? -1))[0];
    const raised = top ? parse(key, top.value) : undefined;
    if (raised !== undefined) out[key] = raised;
  }
  return out;
}

/** On by the registry's own off value: `0` for a flag or limit, `off` for a level that starts with it, an empty list. */
export function isOn(key: string, v: EntitlementValue | undefined): boolean {
  if (v === undefined) return false;
  const def = entitlementDef(key as EntitlementKey);
  if (def.kind === 'level') return !(def.levels[0] === 'off' && v === 'off');
  if (def.kind === 'list') return Array.isArray(v) && v.length > 0;
  return v !== 0;
}

/** Grants whose `requires` are not on in the projected values are held (projected as off); dependants can chain. */
export function holdUnmet(
  base: EntitlementValues,
  wanted: readonly ProjectedGrant[],
  ranks: ReadonlyMap<string, number>,
  now: number,
): GrantRow[] {
  const toRow = (g: ProjectedGrant, held: 0 | 1): GrantRow => ({
    key: g.key,
    kind: g.kind,
    value: g.value,
    source: 'pack',
    source_id: g.sourceId,
    expires_at: g.expiresAt,
    held,
  });
  const free = wanted.filter((g) => g.requires.length === 0).map((g) => toRow(g, 0));
  let waiting = wanted.filter((g) => g.requires.length > 0);
  for (;;) {
    const values = applyGrants(base, free, ranks, now);
    const ready = waiting.filter((g) =>
      g.requires.every((k) => isOn(k, values[k as keyof typeof values])),
    );
    if (ready.length === 0) break;
    free.push(...ready.map((g) => toRow(g, 0)));
    waiting = waiting.filter((g) => !ready.includes(g));
  }
  return [...free, ...waiting.map((g) => toRow(g, 1))].sort(
    (a, b) => a.source_id.localeCompare(b.source_id) || a.key.localeCompare(b.key),
  );
}

export const sameRows = (a: readonly GrantRow[], b: readonly GrantRow[]): boolean =>
  a.length === b.length &&
  a.every((r, i) => {
    const o = b[i];
    return (
      o !== undefined &&
      r.key === o.key &&
      r.kind === o.kind &&
      r.value === o.value &&
      r.source === o.source &&
      r.source_id === o.source_id &&
      r.expires_at === o.expires_at &&
      r.held === o.held
    );
  });

/** What one org's grants do to a write: the journal's before and after, and the pack rows to store with it. */
export interface GrantedValues {
  was: EntitlementValues;
  after: EntitlementValues;
  /** The pack rows the write must store (held re-evaluated against `after`); null when the stored rows already are. */
  grants: GrantRow[] | null;
  /** The pack rows now desired, stored or not. */
  desired: GrantRow[];
  stored: GrantRow[];
}

/**
 * The one resolver every journaling writer uses: `was` is the values the channels last saw (stored grants,
 * expired ones included), `after` the values once the grants are re-projected on `afterBase`, with `held`
 * re-evaluated against it. `ranks` can be passed to share one load across a batch.
 */
export async function grantedValues(
  ctx: ServiceContext,
  orgId: string,
  p: {
    wasBase: EntitlementValues;
    afterBase: EntitlementValues;
    /** Values the grants were held against (the standing overrides over the preset); defaults to `afterBase`. */
    holdBase?: EntitlementValues;
    /** Rows the target plan forbids (a footer a starter plan keeps): stored held, so the rest still projects. */
    forbid?: (row: GrantRow) => boolean;
    now: number;
    ranks?: ReadonlyMap<string, number>;
  },
): Promise<GrantedValues> {
  const [ranks, stored] = await Promise.all([
    p.ranks ?? valueRanks(ctx.env.DB),
    storedGrants(ctx.env.DB, orgId),
  ]);
  const wanted = (await Promise.all(SOURCES.map((s) => s(ctx, orgId, p.now, ranks)))).flat();
  const desired = holdUnmet(p.holdBase ?? p.afterBase, wanted, ranks, p.now).map((r) =>
    p.forbid?.(r) ? { ...r, held: 1 } : r,
  );
  const kept = stored.filter((r) => r.source !== 'pack');
  const same = sameRows(
    stored.filter((r) => r.source === 'pack'),
    desired,
  );
  return {
    was: applyGrants(p.wasBase, stored, ranks, p.now, true),
    after: applyGrants(p.afterBase, [...kept, ...desired], ranks, p.now),
    // An expired notice row is stored again as nothing: the write drops it, so the journal ends it once.
    grants:
      same && !kept.some((r) => r.expires_at !== null && r.expires_at <= p.now) ? null : desired,
    desired,
    stored,
  };
}
