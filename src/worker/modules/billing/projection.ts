import {
  ENTITLEMENT_KEYS,
  type EntitlementValue,
  parseEntitlementValue,
} from '../../../shared/contracts/entitlements.ts';
import { type EntitlementValues, entitlementImpact } from '../../../shared/entitlement-impact.ts';
import { ConflictError } from '../../platform/errors.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { onEntitlementsChanged } from '../channels/entitlement-apply.ts';
import { overrideMaps, parseValuesJson } from '../orgs/preset-values.ts';
import { loadPresetValues } from '../orgs/presets-service.ts';
import { orgEntitlementsRow, presetRows, storedOverrides } from '../orgs/repo-entitlements.ts';
import { resolve } from '../orgs/service-entitlements.ts';
import { type ProjectedGrant, packGrants } from './projection-packs.ts';
import { activeSubscription } from './repo-accounts.ts';
import {
  BATCH,
  dueOrgs,
  type GrantRow,
  storedGrants,
  valueRanks,
  writeProjection,
} from './repo-projection.ts';

type Rows = readonly Pick<GrantRow, 'key' | 'kind' | 'value' | 'expires_at' | 'held'>[];

/** The projection's sources, in order. Each returns the grants it wants now; `projection-packs.ts` is the first. */
const SOURCES = [packGrants] as const;

const parse = (key: string, text: string): EntitlementValue | undefined => {
  try {
    return parseEntitlementValue(key as (typeof ENTITLEMENT_KEYS)[number], JSON.parse(text));
  } catch {
    return undefined;
  }
};

/**
 * The view's rule in code: a limit is the larger of its base plus the live `add` values and its live `raise`
 * values (a null base stays null); a flag or
 * level takes the highest-ranked of its base and the live `raise` values. A held row never counts. With
 * `ignoreExpiry` a stored row counts until the projection removes it, which is what the channels last saw.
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

const isOn = (v: EntitlementValue | undefined): boolean => v !== undefined && v !== 0;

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
      g.requires.every((k) => isOn(values[k as keyof typeof values])),
    );
    if (ready.length === 0) break;
    free.push(...ready.map((g) => toRow(g, 0)));
    waiting = waiting.filter((g) => !ready.includes(g));
  }
  return [...free, ...waiting.map((g) => toRow(g, 1))].sort(
    (a, b) => a.source_id.localeCompare(b.source_id) || a.key.localeCompare(b.key),
  );
}

const sameRows = (a: readonly GrantRow[], b: readonly GrantRow[]): boolean =>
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

/**
 * Projects one org's subscription and purchases onto its entitlements: the preset follows a newer plan, the
 * pack grants are replaced, and the change is journaled as a platform save is (revision, audit row, channel
 * runs). Returns true when it wrote. A plan an admin has since overridden by saving the preset by hand is
 * left alone: the plan only moves the preset while it is newer than the org's last manual preset change.
 */
export async function projectOrg(ctx: ServiceContext, orgId: string): Promise<boolean> {
  const db = ctx.env.DB;
  const now = ctx.clock.now();
  const row = await orgEntitlementsRow(db, orgId);
  if (!row) return false;
  const [sub, metas, presets, overrides, ranks, stored] = await Promise.all([
    activeSubscription(db, orgId),
    presetRows(db),
    loadPresetValues(ctx),
    storedOverrides(db, orgId),
    valueRanks(db),
    storedGrants(db, orgId),
  ]);
  const target =
    sub && sub.plan_id !== row.preset && sub.starts_at >= row.preset_set_at
      ? metas.find((m) => m.preset === sub.plan_id)
      : undefined;
  const currentMeta = metas.find((m) => m.preset === row.preset);
  const { all, standing } = overrideMaps(ctx, overrides, now);
  // An org an earlier preset edit has not moved yet is still on the previous values: its move journals that change.
  const wasBase =
    currentMeta && row.preset_revision < currentMeta.revision
      ? parseValuesJson(ctx, currentMeta.previous_values)
      : (presets.get(row.preset) ?? {});
  const afterBase = presets.get(target?.preset ?? row.preset) ?? {};
  const wanted = (await Promise.all(SOURCES.map((s) => s(ctx, orgId, now, ranks)))).flat();
  const afterResolved = resolve(afterBase, standing);
  const desired = holdUnmet(afterResolved, wanted, ranks, now);
  const kept = stored.filter((r) => r.source !== 'pack');
  if (
    !target &&
    sameRows(
      stored.filter((r) => r.source === 'pack'),
      desired,
    )
  )
    return false;

  const was = applyGrants(resolve(wasBase, all), stored, ranks, now, true);
  const after = applyGrants(afterResolved, [...kept, ...desired], ranks, now);
  const impact = entitlementImpact(was, after);
  const revision = row.revision + 1;
  try {
    await writeProjection(ctx, {
      orgId,
      revision: row.revision,
      now,
      preset: target ? { id: target.preset, revision: target.revision } : null,
      grants: desired,
      audit: {
        actorType: 'system',
        orgId,
        action: 'org.entitlements_update',
        targetType: 'org',
        targetId: orgId,
        detail: {
          via: 'billing',
          ...(target ? { preset: { from: row.preset, to: target.preset } } : {}),
          grants: desired.filter((r) => r.held === 0).length,
          held: desired.filter((r) => r.held === 1).map((r) => r.source_id),
          changes: Object.fromEntries(
            impact.changes.map((c) => [c.key, { from: c.from ?? null, to: c.to ?? null }]),
          ),
          off: impact.counts.off,
          down: impact.counts.down,
          on: impact.counts.on,
          up: impact.counts.up,
          version: revision,
        },
      },
    });
  } catch (error) {
    if (error instanceof ConflictError && error.code === 'ENTITLEMENTS_CHANGED') {
      ctx.log.info('billing.projection_skipped', { orgId, code: 'ENTITLEMENTS_CHANGED' });
      return false;
    }
    throw error;
  }
  await onEntitlementsChanged(ctx, orgId, was, after, 'system', revision);
  ctx.log.info('billing.projected', { orgId, grants: desired.length });
  return true;
}

/** Minute hook `billing.project_due`: every org with projection work, a batch at a time. */
export async function projectDueOrgs(ctx: ServiceContext): Promise<void> {
  for (const { org_id: orgId } of await dueOrgs(ctx.env.DB, ctx.clock.now(), BATCH))
    await projectOrg(ctx, orgId);
}
