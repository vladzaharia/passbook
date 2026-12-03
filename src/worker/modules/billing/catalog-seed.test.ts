import { beforeAll, describe, expect, it } from 'vitest';
import { makeEnv } from '../../../../test/helpers/index.ts';
import { PLAN_IDS } from '../../../shared/catalog/types.ts';
import { CATALOG_V1 } from '../../../shared/catalog/v1.ts';
import { ENTITLEMENT_PRESETS } from '../../../shared/contracts/entitlements/presets.ts';
import { presetValues } from '../../../shared/contracts/entitlements/registry.ts';
import type { AppEnv } from '../../platform/env.ts';
import { getVersionRow, loadCatalog } from './repo-catalog.ts';

let env: AppEnv;
beforeAll(async () => {
  env = await makeEnv();
}, 30_000);

const load = async () => {
  const row = await getVersionRow(env.DB, 1);
  if (!row) throw new Error('no version 1');
  return { row, ...(await loadCatalog(env.DB, row)) };
};

describe('catalog seed (0265)', () => {
  it('equals the code catalog', async () => {
    const { row, catalog } = await load();
    expect(row.status).toBe('published');
    expect(JSON.parse(JSON.stringify(catalog))).toEqual(JSON.parse(JSON.stringify(CATALOG_V1)));
  });

  it('keeps the catalog plan ids and the registry presets in step', () => {
    expect([...PLAN_IDS]).toEqual([...ENTITLEMENT_PRESETS]);
  });

  it('holds the registry preset values for every plan', async () => {
    const { planValues } = await load();
    for (const plan of ENTITLEMENT_PRESETS) expect(planValues[plan]).toEqual(presetValues(plan));
  });

  it('leaves a key newer than the version to the registry value', async () => {
    const rows = await env.DB.prepare(
      "SELECT COUNT(*) AS n FROM catalog_plan_values WHERE version = 1 AND key = 'passes.rolling'",
    ).first<{ n: number }>();
    expect(rows?.n).toBe(0);
    const { planValues } = await load();
    for (const plan of ENTITLEMENT_PRESETS)
      expect(planValues[plan]?.['passes.rolling']).toEqual(presetValues(plan)['passes.rolling']);
  });

  it('keeps a per-plan removal in a published version', async () => {
    const base = await getVersionRow(env.DB, 1);
    await env.DB.prepare(
      "INSERT INTO catalog_versions (version, status, doc_json, created_at) VALUES (97, 'draft', ?, 1)",
    )
      .bind(base?.doc_json ?? '{}')
      .run();
    await env.DB.prepare(
      "INSERT INTO catalog_plans (version, id, name, rank, monthly_minor, annual_minor, sellable, quoted, billable, quote_floor_minor, icon_key) SELECT 97, id, name, rank, monthly_minor, annual_minor, sellable, quoted, billable, quote_floor_minor, icon_key FROM catalog_plans WHERE version = 1 AND id IN ('starter', 'standard')",
    ).run();
    await env.DB.prepare(
      "INSERT INTO catalog_plan_values (version, plan, key, value) VALUES (97, 'starter', 'api.keys', '2'), (97, 'standard', 'templates', '5')",
    ).run();
    await env.DB.prepare(
      "UPDATE catalog_versions SET status = 'published', published_at = 1 WHERE version = 97",
    ).run();
    const row = await getVersionRow(env.DB, 97);
    if (!row) throw new Error('no version 97');
    const { planValues } = await loadCatalog(env.DB, row);
    expect(planValues.starter?.['api.keys']).toBe(2);
    expect(planValues.standard).not.toHaveProperty('api.keys');
    expect(planValues.standard).toHaveProperty('passes.rolling');
  });

  it('turns autoUp on for the three plans and records each add-on includedFrom', async () => {
    const { catalog } = await load();
    expect(catalog.switches.autoUp.plans).toEqual(['starter', 'standard', 'business']);
    expect(catalog.switches.autoUp.on).toBe(true);
    for (const a of CATALOG_V1.addons)
      expect(catalog.addons.find((x) => x.id === a.id)?.includedFrom).toBe(a.includedFrom);
    expect(catalog.addons.some((a) => a.includedFrom === 'standard')).toBe(true);
  });
});

describe('published rows are immutable', () => {
  const tables: [string, string][] = [
    ['catalog_versions', "UPDATE catalog_versions SET doc_json = '{}' WHERE version = 1"],
    ['catalog_plans', "UPDATE catalog_plans SET name = 'x' WHERE version = 1 AND id = 'starter'"],
    [
      'catalog_plan_values',
      "UPDATE catalog_plan_values SET value = '0' WHERE version = 1 AND rowid = 1",
    ],
    ['catalog_meters', 'UPDATE catalog_meters SET included = 1 WHERE version = 1'],
    ['catalog_addons', 'UPDATE catalog_addons SET sellable = 0 WHERE version = 1'],
    ['catalog_addon_plans', 'UPDATE catalog_addon_plans SET price_minor = 1 WHERE version = 1'],
    ['catalog_event_passes', 'UPDATE catalog_event_passes SET price_minor = 1 WHERE version = 1'],
    ['catalog_rows', 'UPDATE catalog_rows SET listed = 0 WHERE version = 1'],
    ['catalog_switches', "UPDATE catalog_switches SET value = '{}' WHERE version = 1"],
  ];
  it.each(tables)('aborts an UPDATE of %s', async (_t, sql) => {
    await expect(env.DB.prepare(sql).run()).rejects.toThrow(/immutable/);
  });
  it.each(tables.map(([t]) => t))('aborts a DELETE from %s', async (t) => {
    await expect(env.DB.prepare(`DELETE FROM ${t} WHERE version = 1`).run()).rejects.toThrow(
      /immutable/,
    );
  });
  it('aborts an INSERT under version 1 and allows a draft', async () => {
    await expect(
      env.DB.prepare(
        "INSERT INTO catalog_switches (version, key, value) VALUES (1, 'x', '{}')",
      ).run(),
    ).rejects.toThrow(/immutable/);
    await env.DB.prepare(
      "INSERT INTO catalog_versions (version, status, doc_json, created_at) VALUES (99, 'draft', '{}', 1)",
    ).run();
    await env.DB.prepare(
      "INSERT INTO catalog_switches (version, key, value) VALUES (99, 'x', '{}')",
    ).run();
    await env.DB.prepare('DELETE FROM catalog_switches WHERE version = 99').run();
    await env.DB.prepare('DELETE FROM catalog_versions WHERE version = 99').run();
  });

  it('aborts INSERT OR REPLACE over a published version and into its child tables', async () => {
    await expect(
      env.DB.prepare(
        "INSERT OR REPLACE INTO catalog_versions (version, status, doc_json, created_at) VALUES (1, 'draft', '{}', 1)",
      ).run(),
    ).rejects.toThrow(/immutable/);
    await expect(
      env.DB.prepare(
        "INSERT OR REPLACE INTO catalog_versions (version, status, doc_json, created_at, published_at) VALUES (98, 'published', '{}', 1, 1)",
      ).run(),
    ).rejects.toThrow(/immutable/);
    await expect(
      env.DB.prepare(
        "INSERT OR REPLACE INTO catalog_switches (version, key, value) VALUES (1, 'autoUp', '{}')",
      ).run(),
    ).rejects.toThrow(/immutable/);
    await expect(
      env.DB.prepare(
        "INSERT OR REPLACE INTO catalog_plan_values (version, plan, key, value) SELECT version, plan, key, '0' FROM catalog_plan_values WHERE version = 1 LIMIT 1",
      ).run(),
    ).rejects.toThrow(/immutable/);
  });
});
