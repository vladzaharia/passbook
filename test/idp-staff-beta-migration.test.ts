import { applyD1Migrations } from 'cloudflare:test';
import { env } from 'cloudflare:workers';
import { describe, expect, it } from 'vitest';

type Migration = { name: string; queries: string[] };
const migrations = (env as unknown as { TEST_MIGRATIONS: Migration[] }).TEST_MIGRATIONS;
const number = (m: Migration) => Number.parseInt(m.name.slice(0, 4), 10);
const db = (env as unknown as Record<string, D1Database>).KEYSET_TEST_DB_30 as D1Database;
const upTo = (n: number) =>
  applyD1Migrations(
    db,
    migrations.filter((m) => number(m) <= n),
  );
const insert = (key: string) =>
  db
    .prepare(
      `INSERT INTO idp_groups (key, kind, friendly_name, created_at) VALUES (?, 'custom', 'Group', 1)`,
    )
    .bind(key)
    .run();

describe('0511 reserves staff and beta', () => {
  it('fails while an idp_groups row already uses a reserved key, then applies once it is gone', async () => {
    await upTo(510);
    await insert('beta');
    await expect(upTo(511)).rejects.toThrow(/CHECK constraint failed/);
    // Groups are immutable; the test lifts the guard to stand in for the operator clearing the row by hand.
    await db.prepare('DROP TRIGGER idp_groups_no_delete').run();
    await db.prepare(`DELETE FROM idp_groups WHERE key = 'beta'`).run();
    await upTo(511);
    await insert('crew');
  });

  it('refuses inserting staff and beta afterwards', async () => {
    await expect(insert('staff')).rejects.toThrow(/reserved group key/);
    await expect(insert('beta')).rejects.toThrow(/reserved group key/);
  });
});
