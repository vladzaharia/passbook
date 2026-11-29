import { env } from 'cloudflare:workers';
import { describe, expect, it } from 'vitest';
import { all, run } from './db.ts';

const queries =
  (
    env as unknown as { TEST_MIGRATIONS: { name: string; queries: string[] }[] }
  ).TEST_MIGRATIONS.find((m) => m.name === '0261_entitlements_api_rate.sql')?.queries ?? [];

describe('0261 api rate', () => {
  it('maps the old key tiers to the nearest new one', async () => {
    const caseOf = queries.find((q) => /CASE rate_tier/.test(q));
    const expr = /(CASE rate_tier .* END)/.exec(caseOf ?? '')?.[1] ?? '';
    expect(expr).not.toBe('');
    for (const [old, next] of [
      ['standard', 't600'],
      ['high', 't3000'],
      ['bulk', 't12000'],
    ] as const) {
      const rows = await all<{ v: string }>(
        env.DB,
        `SELECT ${expr.replace(/rate_tier/, `'${old}'`)} AS v`,
      );
      expect(rows[0]?.v, old).toBe(next);
    }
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
