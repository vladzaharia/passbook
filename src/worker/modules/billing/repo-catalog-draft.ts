import type { z } from 'zod';
import type {
  CatalogPatchSchema,
  CatalogVersionDetailSchema,
} from '../../../shared/contracts/index.ts';
import type { Actor } from '../../platform/actor.ts';
import { grant } from '../../platform/authority.ts';
import { exactlyOne } from '../../platform/authority-checks.ts';
import { tenantSql } from '../../platform/authority-cond.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { HOLD_CODES, noOpenHold } from './repo-catalog-guards.ts';

type Patch = z.infer<typeof CatalogPatchSchema>;
type Detail = z.infer<typeof CatalogVersionDetailSchema>;

const TABLES = [
  'catalog_versions',
  'catalog_plans',
  'catalog_plan_values',
  'catalog_meters',
  'catalog_addons',
  'catalog_addon_plans',
  'catalog_event_passes',
  'catalog_rows',
  'catalog_switches',
];

/** Child tables of a version and the columns a draft copies from the version it starts from. */
const COPIES: [table: string, columns: string[]][] = [
  [
    'catalog_plans',
    [
      'id',
      'name',
      'rank',
      'monthly_minor',
      'annual_minor',
      'sellable',
      'quoted',
      'billable',
      'quote_floor_minor',
      'icon_key',
    ],
  ],
  ['catalog_plan_values', ['plan', 'key', 'value']],
  ['catalog_meters', ['plan', 'meter', 'kind', 'included', 'block_size', 'block_minor']],
  [
    'catalog_addons',
    [
      'id',
      'ord',
      'name',
      'kind',
      'grants',
      'included_from',
      'requires',
      'discountable',
      'sellable',
      'listed',
      'per_unit',
      'icon_key',
    ],
  ],
  ['catalog_addon_plans', ['addon_id', 'plan', 'price_minor']],
  [
    'catalog_event_passes',
    [
      'size',
      'ord',
      'price_minor',
      'attendees',
      'scanners',
      'staff',
      'emails',
      'extra_per_100_minor',
    ],
  ],
  ['catalog_rows', ['ord', 'group_id', 'label', 'icon_key', 'cells', 'listed']],
  ['catalog_switches', ['key', 'value']],
];

export const draftVersionRow = (db: D1Database) =>
  db
    .prepare("SELECT version FROM catalog_versions WHERE status = 'draft' LIMIT 1")
    .first<{ version: number }>();

export async function maxVersion(db: D1Database): Promise<number> {
  const row = await db
    .prepare('SELECT max(version) AS v FROM catalog_versions')
    .first<{ v: number | null }>();
  return row?.v ?? 0;
}

/** A draft that is a copy of `from`, every table, in one grant batch. The version row goes first. */
export async function insertDraft(
  ctx: ServiceContext,
  actor: Actor,
  draft: number,
  from: number,
): Promise<void> {
  const g = grant(ctx, {
    purpose: 'platform.catalog.save',
    principal: actor.principal,
    checks: actor.checks,
    tables: TABLES,
  });
  const src = (table: string, cols: string[]) => ({
    table,
    where: { version: from },
    copy: Object.fromEntries(cols.map((c) => [c, c])),
  });
  g.insertSelect(
    'catalog_versions',
    ['version', 'status', 'created_at'],
    [draft, 'draft', ctx.clock.now()],
    {
      from: src('catalog_versions', ['doc_json']),
      when: [tenantSql("NOT EXISTS (SELECT 1 FROM catalog_versions WHERE status = 'draft')")],
    },
  );
  const mine = [
    tenantSql("EXISTS (SELECT 1 FROM catalog_versions WHERE version = ? AND status = 'draft')", [
      draft,
    ]),
  ];
  for (const [table, cols] of COPIES)
    g.insertSelect(table, ['version'], [draft], { from: src(table, cols), when: mine });
  await g.commit();
}

const flag = (v: unknown) => (typeof v === 'boolean' ? (v ? 1 : 0) : (v as string | number | null));
const PLAN_COLUMNS: Record<string, string> = {
  name: 'name',
  monthlyMinor: 'monthly_minor',
  annualMinor: 'annual_minor',
  sellable: 'sellable',
  quoted: 'quoted',
  billable: 'billable',
  quoteFloorMinor: 'quote_floor_minor',
  iconKey: 'icon_key',
};
const ADDON_COLUMNS: Record<string, string> = {
  name: 'name',
  sellable: 'sellable',
  listed: 'listed',
  discountable: 'discountable',
  includedFrom: 'included_from',
};
const ROW_COLUMNS: Record<string, string> = { label: 'label', listed: 'listed' };

/** The columns a patch names, as `set` for a grant update; empty when it names none. */
function setOf(
  columns: Record<string, string>,
  fields: object,
): Record<string, string | number | null> {
  const out: Record<string, string | number | null> = {};
  for (const [k, v] of Object.entries(fields))
    if (k in columns && v !== undefined) out[columns[k] as string] = flag(v);
  return out;
}

/**
 * Applies a validated patch to a draft in one grant batch. The batch commits only while the version's
 * `doc_json` is still the text the caller read (`rev` moves on every save), so two saves from the same
 * etag cannot both land: the second is a 409 `CATALOG_VERSION_CONFLICT`.
 */
export async function patchDraftRows(
  ctx: ServiceContext,
  actor: Actor,
  v: number,
  doc: string,
  patch: Patch,
  detail: Detail,
): Promise<number> {
  const parsed = JSON.parse(doc) as { rev?: number };
  const next = JSON.stringify({ ...parsed, rev: (parsed.rev ?? 0) + 1 });
  const g = grant(ctx, {
    purpose: 'platform.catalog.save',
    principal: actor.principal,
    checks: [
      ...actor.checks,
      exactlyOne(
        'catalog_versions',
        { version: v, status: 'draft', doc_json: doc },
        undefined,
        'config',
      ),
      noOpenHold(v),
    ],
    codes: HOLD_CODES,
    tables: TABLES,
  });
  g.update('catalog_versions', { set: { doc_json: next }, where: { version: v } });
  const change = (
    table: string,
    columns: Record<string, string>,
    fields: object,
    where: Record<string, string | number>,
  ) => {
    const set = setOf(columns, fields);
    if (Object.keys(set).length) g.update(table, { set, where: { version: v, ...where } });
  };
  for (const [id, fields] of Object.entries(patch.plans ?? {}))
    change('catalog_plans', PLAN_COLUMNS, fields, { id });
  for (const [plan, keys] of Object.entries(patch.removeValues ?? {}))
    for (const key of keys) g.delete('catalog_plan_values', { where: { version: v, plan, key } });
  for (const [plan, values] of Object.entries(patch.planValues ?? {}))
    for (const [key, value] of Object.entries(values)) {
      g.delete('catalog_plan_values', { where: { version: v, plan, key } });
      g.insertSelect(
        'catalog_plan_values',
        ['version', 'plan', 'key', 'value'],
        [v, plan, key, JSON.stringify(value)],
      );
    }
  for (const [plan, meters] of Object.entries(patch.meters ?? {}))
    for (const [meter, t] of Object.entries(meters)) {
      g.delete('catalog_meters', { where: { version: v, plan, meter } });
      if (t !== null)
        g.insertSelect(
          'catalog_meters',
          ['version', 'plan', 'meter', 'kind', 'included', 'block_size', 'block_minor'],
          [
            v,
            plan,
            meter,
            t.kind,
            t.included ?? t.upTo ?? null,
            t.blockSize ?? null,
            t.blockMinor ?? null,
          ],
        );
    }
  for (const [id, fields] of Object.entries(patch.addons ?? {})) {
    change('catalog_addons', ADDON_COLUMNS, fields, { id });
    for (const [plan, price] of Object.entries(fields.plans ?? {})) {
      g.delete('catalog_addon_plans', { where: { version: v, addon_id: id, plan } });
      if (price !== null)
        g.insertSelect(
          'catalog_addon_plans',
          ['version', 'addon_id', 'plan', 'price_minor'],
          [v, id, plan, price.priceMinor],
        );
    }
  }
  const cells = new Map<number, Record<string, unknown>>();
  for (const row of patch.rows ?? []) {
    change('catalog_rows', ROW_COLUMNS, row, { ord: row.ord });
    if (!row.cells) continue;
    const merged = {
      ...(cells.get(row.ord) ?? (detail.rows[row.ord]?.cells as Record<string, unknown>)),
      ...row.cells,
    };
    cells.set(row.ord, merged);
  }
  for (const [ord, merged] of cells)
    g.update('catalog_rows', {
      set: { cells: JSON.stringify(merged) },
      where: { version: v, ord },
    });
  for (const [key, value] of Object.entries(patch.switches ?? {})) {
    g.delete('catalog_switches', { where: { version: v, key } });
    g.insertSelect(
      'catalog_switches',
      ['version', 'key', 'value'],
      [v, key, JSON.stringify(value)],
    );
  }
  await g.commit();
  return g.inspect().writes.length;
}
