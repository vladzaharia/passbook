import { env } from 'cloudflare:workers';
import { describe, expect, it } from 'vitest';
import migration from '../../../migrations/0261_entitlements_api_rate.sql?raw';
import { fixtures, makeApiKey, makeOrg } from '../../../test/helpers/index.ts';
import { all, run } from './db.ts';

const queries =
  (
    env as unknown as { TEST_MIGRATIONS: { name: string; queries: string[] }[] }
  ).TEST_MIGRATIONS.find((m) => m.name === '0261_entitlements_api_rate.sql')?.queries ?? [];

describe('0261 api rate', () => {
  it('maps the old key tiers of a seeded pre-0261 table to the nearest new one', async () => {
    const f = fixtures(env as never);
    const org = await makeOrg(f);
    const keys = await Promise.all(
      [null, 'standard', 'high', 'bulk'].map(() => makeApiKey(f, { orgId: org.id })),
    );
    // Put api_keys back as 0142 left it: a rate_tier column that names the old levels.
    await run(env.DB, 'ALTER TABLE api_keys DROP COLUMN rate_tier');
    await run(
      env.DB,
      "ALTER TABLE api_keys ADD COLUMN rate_tier TEXT CHECK (rate_tier IS NULL OR rate_tier IN ('standard', 'high', 'bulk'))",
    );
    for (const [i, old] of [null, 'standard', 'high', 'bulk'].entries())
      await run(env.DB, 'UPDATE api_keys SET rate_tier = ? WHERE id = ?', [old, keys[i]?.id]);
    // The key statements of the real file, in order.
    const steps = migration
      .split('\n')
      .filter((line) => !line.trim().startsWith('--'))
      .join('\n')
      .split(/;\s*\n/)
      .map((q) => q.trim())
      .filter((q) => /api_keys/.test(q));
    expect(steps).toHaveLength(4);
    for (const q of steps) await run(env.DB, q);
    const rows = await all<{ id: string; rate_tier: string | null }>(
      env.DB,
      'SELECT id, rate_tier FROM api_keys WHERE org_id = ?',
      [org.id],
    );
    const by = new Map(rows.map((r) => [r.id, r.rate_tier]));
    expect(keys.map((k) => by.get(k.id))).toEqual([null, 't600', 't3000', 't12000']);
  });

  it('moves an override of an old level to the nearest tier', async () => {
    const updates = queries.filter((q) => /UPDATE org_entitlement_overrides/.test(q));
    expect(updates).toHaveLength(3);
    await run(
      env.DB,
      "INSERT INTO orgs (id, slug, name, created_at, updated_at) VALUES ('rt-1', 'rt-1', 'rt', 1, 1)",
    );
    for (const [key, old] of [['api.rateTier', '"bulk"']] as const)
      await run(
        env.DB,
        'INSERT INTO org_entitlement_overrides (org_id, key, value, updated_at) VALUES (?, ?, ?, 1)',
        ['rt-1', key, old],
      );
    for (const q of updates) await run(env.DB, q);
    const rows = await all<{ value: string }>(
      env.DB,
      "SELECT value FROM org_entitlement_overrides WHERE org_id = 'rt-1'",
    );
    expect(rows).toEqual([{ value: '"t12000"' }]);
  });

  it('accepts the new tiers on a key and refuses the old ones', async () => {
    const cols = await all<{ sql: string }>(
      env.DB,
      "SELECT sql FROM sqlite_schema WHERE name = 'api_keys'",
    );
    expect(cols[0]?.sql).toContain("'t60', 't120', 't600', 't3000', 't6000', 't12000'");
    expect(cols[0]?.sql).not.toContain("'bulk'");
  });
});

describe('0349 previous_values', () => {
  it('leaves no preset whose previous_values the entitlement parser rejects', async () => {
    const rows = await all<{ preset: string; previous_values: string }>(
      env.DB,
      'SELECT preset, previous_values FROM entitlement_preset_meta WHERE previous_values IS NOT NULL',
    );
    expect(rows.length).toBeGreaterThan(0);
    for (const r of rows) {
      const tier = (JSON.parse(r.previous_values) as Record<string, unknown>)['api.rateTier'];
      expect(['t60', 't120', 't600', 't3000', 't6000', 't12000'], r.preset).toContain(tier);
    }
  });
});
