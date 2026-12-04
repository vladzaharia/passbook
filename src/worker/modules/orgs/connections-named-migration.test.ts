import { env } from 'cloudflare:workers';
import { describe, expect, it } from 'vitest';
import { all, first, run } from '../../platform/db.ts';
import { applyKit } from '../channels/apply-test-fixtures.ts';

describe('0272 connections named', () => {
  it('rewrites recipe items and connection types, and nothing else', async () => {
    const t = await applyKit(1);
    const db = t.kit.env.DB;
    const sql = (
      env as unknown as { TEST_MIGRATIONS: { name: string; queries: string[] }[] }
    ).TEST_MIGRATIONS.find((m) => m.name === '0272_connections_named.sql')?.queries;
    expect(sql?.length).toBe(4);
    const old = [
      'csv-url',
      'webhook-push/shopify-orders',
      'webhook-push/shopify-customers',
      'webhook-push/*',
      'webhook-push/stripe-payments',
    ];
    await run(
      db,
      "UPDATE entitlement_presets SET value = ? WHERE preset = 'trial' AND key = 'connectors'",
      [JSON.stringify(old)],
    );
    await run(
      db,
      "UPDATE entitlement_presets SET value = '[\"*\"]' WHERE preset = 'standard' AND key = 'connectors'",
    );
    await run(
      db,
      "INSERT INTO orgs (id, slug, name, created_at, updated_at) VALUES ('n1', 'n1', 'n1', 1, 1)",
    );
    const conn = (id: string, config: string) =>
      run(
        db,
        "INSERT INTO connections (id, org_id, connector_type, name, config, created_at, updated_at) VALUES (?, 'n1', 'webhook-push', ?, ?, 1, 1)",
        [id, id, config],
      );
    await conn('c1', '{"recipe":"woocommerce-orders"}');
    await conn('c2', '{"recipe":"custom"}');

    for (const q of sql ?? []) await run(db, q);
    for (const q of sql ?? []) await run(db, q);

    const value = async (p: string) =>
      JSON.parse(
        (
          await first<{ value: string }>(
            db,
            "SELECT value FROM entitlement_presets WHERE preset = ? AND key = 'connectors'",
            [p],
          )
        )?.value ?? 'null',
      );
    expect(await value('trial')).toEqual([
      'csv-url',
      'shopify/webhook',
      'webhook-push/*',
      'stripe/webhook',
    ]);
    expect(await value('standard')).toEqual(['*']);
    const types = await all<{ id: string; connector_type: string }>(
      db,
      "SELECT id, connector_type FROM connections WHERE org_id = 'n1' ORDER BY id",
    );
    expect(types).toEqual([
      { id: 'c1', connector_type: 'woocommerce' },
      { id: 'c2', connector_type: 'webhook-push' },
    ]);
  });
});
