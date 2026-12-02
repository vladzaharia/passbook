/** The cheapest self-serve plan covering an Enterprise prospect's volumes and features (10-plan.md §5a.4). */

import type { Addon, Catalog, CatalogPlan, PlanId } from '../../catalog/types.ts';
import {
  ENTITLEMENT_KEYS,
  type EntitlementKey,
  type EntitlementValue,
  presetValues,
} from '../../contracts/entitlements.ts';
import type { QuoteFeatures, QuoteVolumes } from '../../contracts/quotes.ts';
import { rateMonth } from '../rate/rate-month.ts';
import type { HeldAddonLine } from '../rate/types.ts';

/** Counts a self-serve plan covers with its preset, then with packs. */
const COUNTS: readonly (readonly [keyof QuoteVolumes, string])[] = [
  ['scanners', 'scanning.devices'],
  ['doorStaff', 'scanning.staff'],
  ['teamMembers', 'members'],
  ['developerSeats', 'members.developers'],
  ['orgs', 'account.orgs'],
  ['webAddresses', 'domains'],
  ['managedIds', 'identity.managed'],
];

/** Features a self-serve plan has, or buys as an add-on. The rest (uptime, named contact, DPA, org API) are uplifts or contract terms. */
const FEATURES: readonly (readonly [
  keyof QuoteFeatures,
  string,
  (v: EntitlementValue) => boolean,
])[] = [
  ['teamSync', 'members.sync', (v) => v === 1],
  ['auditSevenYears', 'audit.retentionDays', (v) => v === null || Number(v) >= 2555],
  ['stagingOrgs', 'account.staging', (v) => v === 1],
];

/** A count with no registry key yet (unbuilt features) has this much on every plan. */
const UNREGISTERED_BASE: Readonly<Record<string, number>> = { 'account.orgs': 1 };

const registered = (key: string): key is EntitlementKey =>
  (ENTITLEMENT_KEYS as readonly string[]).includes(key);

const rankOf = (catalog: Catalog, id: PlanId | null) =>
  catalog.plans.find((p) => p.id === id)?.rank ?? Number.POSITIVE_INFINITY;

/** A level such as `t600` read as its number. */
const tier = (v: EntitlementValue): number =>
  v === null ? Number.POSITIVE_INFINITY : Number(String(v).replace(/^t/, '')) || 0;

function countAddons(catalog: Catalog, plan: CatalogPlan, key: string, short: number) {
  let best: { line: HeldAddonLine; minor: number } | null = null;
  for (const a of catalog.addons) {
    const price = a.plans[plan.id]?.priceMinor;
    const step = a.grants.find((g) => g.key === key && 'add' in g);
    if (price === undefined || !step || !('add' in step) || step.add <= 0) continue;
    const quantity = Math.ceil(short / step.add);
    if (!best || quantity * price < best.minor)
      best = { line: { id: a.id, quantity }, minor: quantity * price };
  }
  return best?.line ?? null;
}

const featureAddon = (
  catalog: Catalog,
  plan: CatalogPlan,
  key: string,
  meets: (v: EntitlementValue) => boolean,
): Addon | undefined =>
  catalog.addons.find(
    (a) =>
      a.plans[plan.id] !== undefined &&
      a.grants.some((g) => g.key === key && 'set' in g && meets(g.set)),
  );

/** The add-ons `plan` needs to cover everything, or null when it cannot. Unsold add-ons count at their list price. */
export function coverage(
  catalog: Catalog,
  plan: CatalogPlan,
  v: QuoteVolumes,
  f: QuoteFeatures,
): HeldAddonLine[] | null {
  const preset = presetValues(plan.id);
  const lines: HeldAddonLine[] = [];
  for (const [field, key] of COUNTS) {
    const need = v[field] as number;
    const base = registered(key) ? preset[key] : (UNREGISTERED_BASE[key] ?? 0);
    if (base === null || need <= Number(base)) continue;
    const line = countAddons(catalog, plan, key, need - Number(base));
    if (!line) return null;
    lines.push(line);
  }
  if (tier(preset['api.rateTier']) < v.apiPeakPerMinute) return null;
  for (const [field, key, meets] of FEATURES) {
    if (!f[field]) continue;
    if (registered(key) && meets(preset[key])) continue;
    const included = catalog.addons.some(
      (a) =>
        a.grants.some((g) => g.key === key) && rankOf(catalog, a.includedFrom) <= (plan.rank ?? 0),
    );
    if (included) continue;
    const a = featureAddon(catalog, plan, key, meets);
    if (!a) return null;
    lines.push({ id: a.id, quantity: 1 });
  }
  return lines;
}

export interface ListEquivalent {
  plan: PlanId;
  totalMinor: number;
  addons: HeldAddonLine[];
}

/** The cheapest peak month among the self-serve plans that cover the volumes, uncapped; null when none does. */
export function listEquivalent(
  catalog: Catalog,
  v: QuoteVolumes,
  f: QuoteFeatures,
  discount: boolean,
): ListEquivalent | null {
  const usage = {
    live_passes: v.livePeak,
    passes_issued: v.issuedPerMonth,
    emails: v.emailsPerMonth,
  };
  let best: ListEquivalent | null = null;
  for (const plan of catalog.plans) {
    if (!plan.sellable || plan.quoted || !plan.billable || plan.rank === null || !plan.meters)
      continue;
    const hard = Object.entries(usage).some(([m, n]) => {
      const t = plan.meters?.[m as keyof typeof usage];
      return t?.kind === 'hard' && n > t.included;
    });
    if (hard) continue;
    const addons = coverage(catalog, plan, v, f);
    if (!addons) continue;
    // No overage cap: self-serve would pause new passes at it, so a capped month understates the volume.
    const totalMinor = rateMonth({
      catalog,
      plan: plan.id,
      interval: 'month',
      days: 30,
      usage,
      addons,
      discount,
      capMinor: Number.MAX_SAFE_INTEGER,
    }).total;
    if (!best || totalMinor < best.totalMinor) best = { plan: plan.id, totalMinor, addons };
  }
  return best;
}
