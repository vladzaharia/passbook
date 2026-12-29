import { applyD1Migrations } from 'cloudflare:test';
import { env } from 'cloudflare:workers';
import { expect, it } from 'vitest';
import type { Mode } from '../src/shared/contracts/common.ts';
import type { WalletProvider } from '../src/shared/contracts/wallet-providers.ts';
import { RELEASE } from '../src/worker/modules/wallet-providers/release.ts';
import { applyCheckpoint, migrationCheckpoints } from './setup/migration-checkpoints.ts';

type Master = { type: string; name: string; sql: string };

const schema = (db: D1Database) =>
  db
    .prepare(
      "SELECT type, name, sql FROM sqlite_master WHERE sql IS NOT NULL AND name NOT LIKE 'sqlite_%' ORDER BY type, name",
    )
    .all<Master>()
    // _cf_* belongs to the D1 runtime, not to the migrations.
    .then((r) => r.results.filter((row) => !row.name.startsWith('_cf_')));

const tables = async (db: D1Database, schemaRows: Master[]) => {
  const out: Record<string, unknown[]> = {};
  const names = schemaRows.filter((row) => row.type === 'table').map((row) => row.name);
  // Keep every seed row in the comparison without a D1 round trip for each empty table.
  for (let start = 0; start < names.length; start += 50) {
    const chunk = names.slice(start, start + 50);
    const batch = await db.batch<Record<string, unknown>>(
      chunk.map((name) => db.prepare(`SELECT * FROM "${name.replaceAll('"', '""')}"`)),
    );
    expect(batch).toHaveLength(chunk.length);
    chunk.forEach((name, index) => {
      const result = batch[index];
      if (!result?.success) throw new Error(`Could not check seed rows for ${name}`);
      out[name] = result.results.map(({ applied_at: _applied, ...row }) => row);
    });
  }
  return out;
};

const real = (env as unknown as Record<string, D1Database>).KEYSET_TEST_DB_31 as D1Database;
const migrations = env.TEST_MIGRATIONS;
// A single database walks the real D1 history. Check each prefix in order and
// keep a filtered run independent by submitting the complete prefix each time.
it.each(migrationCheckpoints(migrations))(
  'records every migration through $name exactly once in order',
  ({ count }) => applyCheckpoint(real, migrations.slice(0, count)),
);

// The worker setup applies tools/build-test-schema.ts output instead of the migrations.
it('the snapshot the setup applies equals the real migrations, schema and seed data', async () => {
  await applyD1Migrations(real, migrations);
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
  const snapshotSchema = await schema(env.DB);
  const migratedSchema = await schema(real);
  expect(snapshotSchema).toEqual(migratedSchema);
  expect(await tables(env.DB, snapshotSchema)).toEqual(await tables(real, migratedSchema));
});
