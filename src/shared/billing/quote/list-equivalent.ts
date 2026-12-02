/** The cheapest self-serve plan covering an Enterprise prospect's volumes and features (10-plan.md §5a.4). */

import type { Addon, Catalog, CatalogPlan, PlanId } from '../../catalog/types.ts';
import {
  ENTITLEMENT_KEYS,
  type EntitlementKey,
  type EntitlementValue,
  presetValues,
} from '../../contracts/entitlements.ts';
import type { QuoteFeatures, QuoteTerms, QuoteVolumes } from '../../contracts/quotes.ts';
import { rateMonth } from '../rate/rate-month.ts';
import type { HeldAddonLine, RateUsage } from '../rate/types.ts';

/** Counts a self-serve plan covers with its preset, then with packs. */
export const COUNTS: readonly (readonly [keyof QuoteVolumes, string])[] = [
  ['scanners', 'scanning.devices'],
  ['doorStaff', 'scanning.staff'],
  ['teamMembers', 'members'],
  ['developerSeats', 'members.developers'],
  ['orgs', 'account.orgs'],
  ['webAddresses', 'domains'],
  ['managedIds', 'identity.managed'],
];

/** Features a self-serve plan has, or buys as an add-on. The rest (uptime, named contact, DPA, org API) are uplifts or contract terms. */
export const FEATURES: readonly (readonly [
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

/** The cheapest add-on on `plan` that sets `key`, whose `requires` the preset or the lines already chosen meet. */
function featureAddon(
  catalog: Catalog,
  plan: CatalogPlan,
  key: string,
  meets: (v: EntitlementValue) => boolean,
  lines: readonly HeldAddonLine[],
): Addon | undefined {
  const preset = presetValues(plan.id);
  const granted = new Set(
    lines.flatMap((l) => catalog.addons.find((a) => a.id === l.id)?.grants.map((g) => g.key) ?? []),
  );
  const on = (k: string) =>
    granted.has(k) || (registered(k) && ![undefined, 0, false].includes(preset[k] as never));
  let best: Addon | undefined;
  for (const a of catalog.addons) {
    const price = a.plans[plan.id]?.priceMinor;
    if (price === undefined || !a.requires.every(on)) continue;
    if (!a.grants.some((g) => g.key === key && 'set' in g && meets(g.set))) continue;
    if (!best || price < (best.plans[plan.id]?.priceMinor ?? Number.POSITIVE_INFINITY)) best = a;
  }
  return best;
}

/** The add-ons `plan` needs to cover everything, or null when it cannot. Unsold add-ons count at their list price. */
export function coverage(
  catalog: Catalog,
  plan: CatalogPlan,
  v: QuoteVolumes,
  f: QuoteFeatures,
  checkApi = true,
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
  if (checkApi && tier(preset['api.rateTier']) < v.apiPeakPerMinute) return null;
  for (const [field, key, meets] of FEATURES) {
    if (!f[field]) continue;
    if (registered(key) && meets(preset[key])) continue;
    const included = catalog.addons.some(
      (a) =>
        a.grants.some((g) => g.key === key) && rankOf(catalog, a.includedFrom) <= (plan.rank ?? 0),
    );
    if (included) continue;
    const a = featureAddon(catalog, plan, key, meets, lines);
    if (!a) return null;
    lines.push({ id: a.id, quantity: 1 });
  }
  return lines;
}

export interface ListEquivalent {
  plan: PlanId;
  totalMinor: number;
  addons: HeldAddonLine[];
  /** No self-serve plan reaches the API peak: this is the top plan that covers the rest. */
  apiAboveTiers: boolean;
}

/** A month's price: annual plan and add-on fees are the year's price ÷ 12, usage is a peak month. */
function monthlyTotal(
  catalog: Catalog,
  plan: PlanId,
  addons: HeldAddonLine[],
  usage: RateUsage,
  discount: boolean,
  billing: QuoteTerms['billing'],
): number {
  // No overage cap: self-serve would pause new passes at it, so a capped month understates the volume.
  const input = {
    catalog,
    plan,
    days: 30,
    usage,
    addons,
    discount,
    capMinor: Number.MAX_SAFE_INTEGER,
  };
  if (billing === 'monthly') return rateMonth({ ...input, interval: 'month' }).total;
  const { lines } = rateMonth({
    ...input,
    interval: 'year',
    term: { starts: true, days: 365, daysLeft: 365 },
  });
  const advance = lines
    .filter((l) => l.timing === 'advance')
    .reduce((n, l) => n + l.amountMinor, 0);
  const arrears = lines
    .filter((l) => l.timing === 'arrears')
    .reduce((n, l) => n + l.amountMinor, 0);
  return Math.round(advance / 12) + arrears;
}

/**
 * The cheapest peak month among the self-serve plans that cover the volumes; null when none does. When only the
 * API peak is out of reach (above every rate tier), the highest-ranked plan that covers the rest stands in.
 */
export function listEquivalent(
  catalog: Catalog,
  v: QuoteVolumes,
  f: QuoteFeatures,
  discount: boolean,
  billing: QuoteTerms['billing'],
): ListEquivalent | null {
  const usage = {
    live_passes: v.livePeak,
    passes_issued: v.issuedPerMonth,
    emails: v.emailsPerMonth,
  };
  const plans = catalog.plans.filter((plan) => {
    if (!plan.sellable || plan.quoted || !plan.billable || plan.rank === null || !plan.meters)
      return false;
    return !Object.entries(usage).some(([m, n]) => {
      const t = plan.meters?.[m as keyof typeof usage];
      return t?.kind === 'hard' && n > t.included;
    });
  });
  const rate = (plan: CatalogPlan, addons: HeldAddonLine[], apiAboveTiers: boolean) => ({
    plan: plan.id,
    totalMinor: monthlyTotal(catalog, plan.id, addons, usage, discount, billing),
    addons,
    apiAboveTiers,
  });
  let best: ListEquivalent | null = null;
  for (const plan of plans) {
    const addons = coverage(catalog, plan, v, f);
    if (!addons) continue;
    const r = rate(plan, addons, false);
    if (!best || r.totalMinor < best.totalMinor) best = r;
  }
  if (best) return best;
  let top: { plan: CatalogPlan; addons: HeldAddonLine[] } | null = null;
  for (const plan of plans) {
    const addons = coverage(catalog, plan, v, f, false);
    if (addons && (!top || (plan.rank ?? 0) > (top.plan.rank ?? 0))) top = { plan, addons };
  }
  return top && rate(top.plan, top.addons, true);
}
