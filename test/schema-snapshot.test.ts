import { applyD1Migrations } from 'cloudflare:test';
import { env } from 'cloudflare:workers';
import { expect, it } from 'vitest';
import type { Mode } from '../src/shared/contracts/common.ts';
import type { WalletProvider } from '../src/shared/contracts/wallet-providers.ts';
import { RELEASE } from '../src/worker/modules/wallet-providers/release.ts';

type Master = { type: string; name: string; sql: string };

const schema = (db: D1Database) =>
  db
    .prepare(
      "SELECT type, name, sql FROM sqlite_master WHERE sql IS NOT NULL AND name NOT LIKE 'sqlite_%' ORDER BY type, name",
    )
    .all<Master>()
    // _cf_* belongs to the D1 runtime, not to the migrations.
    .then((r) => r.results.filter((row) => !row.name.startsWith('_cf_')));

const tables = async (db: D1Database) => {
  const out: Record<string, unknown[]> = {};
  for (const { name } of (await schema(db)).filter((row) => row.type === 'table')) {
    const rows = await db.prepare(`SELECT * FROM "${name}"`).all<Record<string, unknown>>();
    out[name] = rows.results.map((row) => {
      const { applied_at: _applied, ...rest } = row;
      return rest;
    });
  }
  return out;
};

// The worker setup applies tools/build-test-schema.ts output instead of the migrations.
it('the snapshot the setup applies equals the real migrations, schema and seed data', async () => {
  const real = (env as unknown as Record<string, D1Database>).KEYSET_TEST_DB_31 as D1Database;
  await applyD1Migrations(real, env.TEST_MIGRATIONS);
  // The setup starts the wallet release dark (test/setup/apply-migrations.ts); everything else is as migrated.
  const released = await real
    .prepare('SELECT provider, mode, state, changed_at FROM wallet_provider_releases')
    .all<{
      provider: string;
      mode: string;
      state: string;
      changed_at: number;
    }>();
  // The shipped constant and the migrated rows are the same release.
  for (const r of released.results)
    expect(r.state, `${r.provider} ${r.mode}`).toBe(
      RELEASE[r.provider as WalletProvider][r.mode as Mode],
    );
  for (const r of released.results)
    await env.DB.prepare(
      'UPDATE wallet_provider_releases SET state = ?, changed_at = ? WHERE provider = ? AND mode = ?',
    )
      .bind(r.state, r.changed_at, r.provider, r.mode)
      .run();
  expect(await schema(env.DB)).toEqual(await schema(real));
  expect(await tables(env.DB)).toEqual(await tables(real));
});
