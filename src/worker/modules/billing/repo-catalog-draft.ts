import type { z } from 'zod';
import type { CatalogPatchSchema } from '../../../shared/contracts/index.ts';

type Patch = z.infer<typeof CatalogPatchSchema>;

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

/** A draft that is a copy of `from`, every table. The version row goes first: a draft's children are writable. */
export async function insertDraft(
  db: D1Database,
  draft: number,
  from: number,
  now: number,
): Promise<void> {
  const copy = (sql: string) => db.prepare(sql).bind(draft, from);
  await db.batch([
    db
      .prepare(
        "INSERT INTO catalog_versions (version, status, doc_json, created_at) SELECT ?, 'draft', doc_json, ? FROM catalog_versions WHERE version = ?",
      )
      .bind(draft, now, from),
    copy(
      'INSERT INTO catalog_plans (version, id, name, rank, monthly_minor, annual_minor, sellable, quoted, billable, quote_floor_minor, icon_key) SELECT ?, id, name, rank, monthly_minor, annual_minor, sellable, quoted, billable, quote_floor_minor, icon_key FROM catalog_plans WHERE version = ?',
    ),
    copy(
      'INSERT INTO catalog_plan_values (version, plan, key, value) SELECT ?, plan, key, value FROM catalog_plan_values WHERE version = ?',
    ),
    copy(
      'INSERT INTO catalog_meters (version, plan, meter, kind, included, block_size, block_minor) SELECT ?, plan, meter, kind, included, block_size, block_minor FROM catalog_meters WHERE version = ?',
    ),
    copy(
      'INSERT INTO catalog_addons (version, id, ord, name, kind, grants, included_from, requires, discountable, sellable, listed, per_unit, icon_key) SELECT ?, id, ord, name, kind, grants, included_from, requires, discountable, sellable, listed, per_unit, icon_key FROM catalog_addons WHERE version = ?',
    ),
    copy(
      'INSERT INTO catalog_addon_plans (version, addon_id, plan, price_minor) SELECT ?, addon_id, plan, price_minor FROM catalog_addon_plans WHERE version = ?',
    ),
    copy(
      'INSERT INTO catalog_event_passes (version, size, ord, price_minor, attendees, scanners, staff, emails, extra_per_100_minor) SELECT ?, size, ord, price_minor, attendees, scanners, staff, emails, extra_per_100_minor FROM catalog_event_passes WHERE version = ?',
    ),
    copy(
      'INSERT INTO catalog_rows (version, ord, group_id, label, icon_key, cells, listed) SELECT ?, ord, group_id, label, icon_key, cells, listed FROM catalog_rows WHERE version = ?',
    ),
    copy(
      'INSERT INTO catalog_switches (version, key, value) SELECT ?, key, value FROM catalog_switches WHERE version = ?',
    ),
  ]);
}

/** `CASE WHEN set THEN value ELSE column END` binds for each key: a field left out keeps the column. */
function sets(fields: Record<string, unknown>, keys: string[]): unknown[] {
  return keys.flatMap((k) => {
    const v = fields[k];
    return [v === undefined ? 0 : 1, typeof v === 'boolean' ? (v ? 1 : 0) : (v ?? null)];
  });
}
const touches = (fields: Record<string, unknown>, keys: string[]) =>
  keys.some((k) => fields[k] !== undefined);

const PLAN_KEYS = [
  'name',
  'monthlyMinor',
  'annualMinor',
  'sellable',
  'quoted',
  'billable',
  'quoteFloorMinor',
  'iconKey',
];
const ADDON_KEYS = ['name', 'sellable', 'listed', 'discountable', 'includedFrom'];
const ROW_KEYS = ['label', 'listed'];

/** The statements that apply a validated patch to a draft, in one batch. */
export function patchStatements(db: D1Database, v: number, patch: Patch): D1PreparedStatement[] {
  const out: D1PreparedStatement[] = [];
  for (const [id, fields] of Object.entries(patch.plans ?? {}))
    if (touches(fields, PLAN_KEYS))
      out.push(
        db
          .prepare(
            'UPDATE catalog_plans SET name = CASE WHEN ? THEN ? ELSE name END, monthly_minor = CASE WHEN ? THEN ? ELSE monthly_minor END, annual_minor = CASE WHEN ? THEN ? ELSE annual_minor END, sellable = CASE WHEN ? THEN ? ELSE sellable END, quoted = CASE WHEN ? THEN ? ELSE quoted END, billable = CASE WHEN ? THEN ? ELSE billable END, quote_floor_minor = CASE WHEN ? THEN ? ELSE quote_floor_minor END, icon_key = CASE WHEN ? THEN ? ELSE icon_key END WHERE version = ? AND id = ?',
          )
          .bind(...sets(fields, PLAN_KEYS), v, id),
      );
  for (const [plan, values] of Object.entries(patch.planValues ?? {}))
    for (const [key, value] of Object.entries(values))
      out.push(
        value === null
          ? db
              .prepare('DELETE FROM catalog_plan_values WHERE version = ? AND plan = ? AND key = ?')
              .bind(v, plan, key)
          : db
              .prepare(
                'INSERT INTO catalog_plan_values (version, plan, key, value) VALUES (?, ?, ?, ?) ON CONFLICT (version, plan, key) DO UPDATE SET value = excluded.value',
              )
              .bind(v, plan, key, JSON.stringify(value)),
      );
  for (const [plan, meters] of Object.entries(patch.meters ?? {}))
    for (const [meter, t] of Object.entries(meters))
      out.push(
        t === null
          ? db
              .prepare('DELETE FROM catalog_meters WHERE version = ? AND plan = ? AND meter = ?')
              .bind(v, plan, meter)
          : db
              .prepare(
                'INSERT INTO catalog_meters (version, plan, meter, kind, included, block_size, block_minor) VALUES (?, ?, ?, ?, ?, ?, ?) ON CONFLICT (version, plan, meter) DO UPDATE SET kind = excluded.kind, included = excluded.included, block_size = excluded.block_size, block_minor = excluded.block_minor',
              )
              .bind(
                v,
                plan,
                meter,
                t.kind,
                t.included ?? t.upTo ?? null,
                t.blockSize ?? null,
                t.blockMinor ?? null,
              ),
      );
  for (const [id, fields] of Object.entries(patch.addons ?? {})) {
    if (touches(fields, ADDON_KEYS))
      out.push(
        db
          .prepare(
            'UPDATE catalog_addons SET name = CASE WHEN ? THEN ? ELSE name END, sellable = CASE WHEN ? THEN ? ELSE sellable END, listed = CASE WHEN ? THEN ? ELSE listed END, discountable = CASE WHEN ? THEN ? ELSE discountable END, included_from = CASE WHEN ? THEN ? ELSE included_from END WHERE version = ? AND id = ?',
          )
          .bind(...sets(fields, ADDON_KEYS), v, id),
      );
    for (const [plan, price] of Object.entries(fields.plans ?? {}))
      out.push(
        price === null
          ? db
              .prepare(
                'DELETE FROM catalog_addon_plans WHERE version = ? AND addon_id = ? AND plan = ?',
              )
              .bind(v, id, plan)
          : db
              .prepare(
                'INSERT INTO catalog_addon_plans (version, addon_id, plan, price_minor) VALUES (?, ?, ?, ?) ON CONFLICT (version, addon_id, plan) DO UPDATE SET price_minor = excluded.price_minor',
              )
              .bind(v, id, plan, price.priceMinor),
      );
  }
  for (const row of patch.rows ?? []) {
    if (touches(row, ROW_KEYS))
      out.push(
        db
          .prepare(
            'UPDATE catalog_rows SET label = CASE WHEN ? THEN ? ELSE label END, listed = CASE WHEN ? THEN ? ELSE listed END WHERE version = ? AND ord = ?',
          )
          .bind(...sets(row, ROW_KEYS), v, row.ord),
      );
    for (const [plan, cell] of Object.entries(row.cells ?? {}))
      out.push(
        db
          .prepare(
            "UPDATE catalog_rows SET cells = json_set(cells, '$.' || ?, json(?)) WHERE version = ? AND ord = ?",
          )
          .bind(plan, JSON.stringify(cell), v, row.ord),
      );
  }
  for (const [key, value] of Object.entries(patch.switches ?? {}))
    out.push(
      db
        .prepare(
          'INSERT INTO catalog_switches (version, key, value) VALUES (?, ?, ?) ON CONFLICT (version, key) DO UPDATE SET value = excluded.value',
        )
        .bind(v, key, JSON.stringify(value)),
    );
  return out;
}
