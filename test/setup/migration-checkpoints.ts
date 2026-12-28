import { applyD1Migrations, type D1Migration } from 'cloudflare:test';
import { beforeAll, expect } from 'vitest';

// Each prefix is a resumable boundary. Keep D1's real transaction per migration,
// including the migration journal, even on a fixture with hundreds of upgrades.
const size = 80;
export function migrationCheckpoints(migrations: D1Migration[]) {
  return migrations.flatMap((migration, index) =>
    (index + 1) % size === 0 || index === migrations.length - 1
      ? [{ name: migration.name, count: index + 1 }]
      : [],
  );
}

export async function applyCheckpoint(db: D1Database, prefix: D1Migration[]) {
  await applyD1Migrations(db, prefix);
  const { results } = await db
    .prepare('SELECT name FROM d1_migrations ORDER BY id')
    .all<{ name: string }>();
  expect(results.map(({ name }) => name).slice(0, prefix.length)).toEqual(
    prefix.map(({ name }) => name),
  );
}

export function beforeMigrations(getDb: () => D1Database, migrations: D1Migration[]) {
  for (const { count } of migrationCheckpoints(migrations)) {
    beforeAll(() => applyCheckpoint(getDb(), migrations.slice(0, count)));
  }
}
