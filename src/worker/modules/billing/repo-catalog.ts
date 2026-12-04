import {
  type Catalog,
  type CatalogPlan,
  type MeterId,
  type MeterTerms,
  PLAN_IDS,
  type PlanId,
} from '../../../shared/catalog/types.ts';
import type { EntitlementPreset } from '../../../shared/contracts/entitlements/presets.ts';
import { presetValues } from '../../../shared/contracts/entitlements/registry.ts';

/** Published versions only (in a draft an absent key is a removal). A key no plan of the version stores is newer than it and reads the registry's plan value; a key held by some plan stays as stored, so a per-plan removal stays a removal. */
function withNewerKeys(
  planValues: Record<string, Record<string, unknown>>,
): Record<string, Record<string, unknown>> {
  const stored = new Set(Object.values(planValues).flatMap((own) => Object.keys(own)));
  return Object.fromEntries(
    Object.entries(planValues).map(([plan, own]) => [
      plan,
      {
        ...Object.fromEntries(
          Object.entries(presetValues(plan as EntitlementPreset)).filter(
            ([key]) => !stored.has(key),
          ),
        ),
        ...own,
      },
    ]),
  );
}

export interface VersionRow {
  version: number;
  status: 'draft' | 'published';
  doc_json: string;
  created_at: number;
  published_at: number | null;
}

/** Newest first; `before` is the last version of the previous page. */
export async function listVersionRows(
  db: D1Database,
  before: number,
  limit: number,
): Promise<VersionRow[]> {
  const { results } = await db
    .prepare('SELECT * FROM catalog_versions WHERE version < ? ORDER BY version DESC LIMIT ?')
    .bind(before, limit)
    .all<VersionRow>();
  return results;
}

export const getVersionRow = (db: D1Database, version: number) =>
  db.prepare('SELECT * FROM catalog_versions WHERE version = ?').bind(version).first<VersionRow>();

export async function latestPublishedVersion(db: D1Database): Promise<VersionRow | null> {
  return db
    .prepare(
      "SELECT * FROM catalog_versions WHERE status = 'published' ORDER BY version DESC LIMIT 1",
    )
    .first<VersionRow>();
}

const bool = (n: number) => n === 1;

interface Rows {
  plans: Record<string, unknown>[];
  values: { plan: string; key: string; value: string }[];
  meters: Record<string, unknown>[];
  addons: Record<string, unknown>[];
  addonPlans: { addon_id: string; plan: string; price_minor: number }[];
  sizes: Record<string, unknown>[];
  rows: Record<string, unknown>[];
  switches: { key: string; value: string }[];
}

async function readRows(db: D1Database, v: number): Promise<Rows> {
  const q = (sql: string) => db.prepare(sql).bind(v);
  const [plans, values, meters, addons, addonPlans, sizes, rows, switches] = await db.batch([
    q('SELECT * FROM catalog_plans WHERE version = ?'),
    q('SELECT plan, key, value FROM catalog_plan_values WHERE version = ?'),
    q('SELECT * FROM catalog_meters WHERE version = ?'),
    q('SELECT * FROM catalog_addons WHERE version = ? ORDER BY ord'),
    q('SELECT addon_id, plan, price_minor FROM catalog_addon_plans WHERE version = ?'),
    q('SELECT * FROM catalog_event_passes WHERE version = ? ORDER BY ord'),
    q('SELECT * FROM catalog_rows WHERE version = ? ORDER BY ord'),
    q('SELECT key, value FROM catalog_switches WHERE version = ?'),
  ]);
  return {
    plans: plans?.results ?? [],
    values: (values?.results ?? []) as Rows['values'],
    meters: meters?.results ?? [],
    addons: addons?.results ?? [],
    addonPlans: (addonPlans?.results ?? []) as Rows['addonPlans'],
    sizes: sizes?.results ?? [],
    rows: rows?.results ?? [],
    switches: (switches?.results ?? []) as Rows['switches'],
  } as Rows;
}

function meterOf(r: Record<string, unknown>): MeterTerms {
  const kind = r.kind as MeterTerms['kind'];
  if (kind === 'agreed') return { kind };
  if (kind === 'review') return { kind, upTo: r.included as number };
  if (kind === 'hard') return { kind, included: r.included as number };
  return {
    kind,
    included: r.included as number,
    blockSize: r.block_size as number,
    blockMinor: r.block_minor as number,
  };
}

export interface LoadedCatalog {
  catalog: Catalog;
  planValues: Record<string, Record<string, unknown>>;
}

/** One version as the catalog type (see src/shared/catalog/types.ts) plus its per-plan entitlement values. */
/** `withNewer: false` reads the stored rows only (for comparing a draft with its base). */
export async function loadCatalog(
  db: D1Database,
  row: VersionRow,
  withNewer = true,
): Promise<LoadedCatalog> {
  const r = await readRows(db, row.version);
  const doc = JSON.parse(row.doc_json) as Pick<Catalog, 'groups' | 'terms' | 'currency'> & {
    eventPass: Omit<Catalog['eventPass'], 'sizes'>;
  };
  const plans: CatalogPlan[] = r.plans.map((p) => {
    const own = r.meters.filter((m) => m.plan === p.id);
    return {
      id: p.id as PlanId,
      name: p.name as string,
      rank: p.rank as number | null,
      monthlyMinor: p.monthly_minor as number | null,
      annualMinor: p.annual_minor as number | null,
      sellable: bool(p.sellable as number),
      quoted: bool(p.quoted as number),
      billable: bool(p.billable as number),
      quoteFloorMinor: p.quote_floor_minor as number | null,
      iconKey: p.icon_key as string | null,
      meters: own.length
        ? (Object.fromEntries(own.map((m) => [m.meter as MeterId, meterOf(m)])) as Record<
            MeterId,
            MeterTerms
          >)
        : null,
    };
  });
  plans.sort((a, b) => ORDER.indexOf(a.id) - ORDER.indexOf(b.id));
  const planValues: Record<string, Record<string, unknown>> = {};
  for (const v of r.values) {
    const own = planValues[v.plan] ?? {};
    own[v.key] = JSON.parse(v.value);
    planValues[v.plan] = own;
  }
  const catalog = {
    version: row.version,
    currency: doc.currency,
    plans,
    addons: r.addons.map((a) => ({
      id: a.id as string,
      name: a.name as string,
      kind: a.kind,
      grants: JSON.parse(a.grants as string),
      includedFrom: a.included_from,
      requires: JSON.parse(a.requires as string),
      discountable: bool(a.discountable as number),
      sellable: bool(a.sellable as number),
      listed: bool(a.listed as number),
      perUnit: bool(a.per_unit as number),
      iconKey: a.icon_key as string,
      plans: Object.fromEntries(
        r.addonPlans
          .filter((p) => p.addon_id === a.id)
          .map((p) => [p.plan, { priceMinor: p.price_minor }]),
      ),
    })),
    eventPass: {
      ...doc.eventPass,
      sizes: r.sizes.map((s) => ({
        id: s.size,
        priceMinor: s.price_minor,
        attendees: s.attendees,
        scanners: s.scanners,
        staff: s.staff,
        emails: s.emails,
        extraPer100Minor: s.extra_per_100_minor,
      })),
    },
    groups: doc.groups,
    rows: r.rows.map((x) => ({
      group: x.group_id,
      label: x.label,
      iconKey: x.icon_key,
      cells: JSON.parse(x.cells as string),
      listed: bool(x.listed as number),
    })),
    switches: Object.fromEntries(r.switches.map((s) => [s.key, JSON.parse(s.value)])),
    terms: doc.terms,
  } as unknown as Catalog;
  return {
    catalog,
    planValues: withNewer && row.status === 'published' ? withNewerKeys(planValues) : planValues,
  };
}

const ORDER: readonly string[] = PLAN_IDS;
