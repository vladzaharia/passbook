import { applyD1Migrations } from 'cloudflare:test';
import { env } from 'cloudflare:workers';
import { beforeAll, describe, expect, it } from 'vitest';

type Migration = { name: string; queries: string[] };
const migrations = (env as unknown as { TEST_MIGRATIONS: Migration[] }).TEST_MIGRATIONS;
const number = (m: Migration) => Number.parseInt(m.name.slice(0, 4), 10);
/** This file's own migration: 0565_identify_input_hash.sql. */
const OWN = 565;
const db = (env as unknown as Record<string, D1Database>).KEYSET_TEST_DB_30 as D1Database;
const rows = async <T>(sql: string) => (await db.prepare(sql).all<T>()).results;
const COLUMNS =
  'id, org_id, mode, scanner_id, actor_key, staff_id, api_key_id, user_id, pass_id, template_id, outcome, reason, method, via, rolling_step, notes_shown, recent_shown, used_scan_id, idempotency_key, at';

let before: unknown[];

beforeAll(async () => {
  await applyD1Migrations(
    db,
    migrations.filter((m) => number(m) < OWN),
  );
  await db.batch([
    db.prepare(
      "INSERT INTO orgs (id, slug, name, status, created_at, updated_at) VALUES ('o1', 'o1', 'O', 'active', 1, 1)",
    ),
    db.prepare(
      `INSERT INTO scan_identifies (id, org_id, mode, scanner_id, actor_key, outcome, reason, method, via, rolling_step, notes_shown, recent_shown, used_scan_id, idempotency_key, at)
       VALUES ('i1', 'o1', 'live', 'sc', 's:sc', 'not_found', 'not_found', 'camera', 'scan', 3, 2, 1, 'u1', 'k1', 100),
              ('i2', 'o1', 'test', NULL, 'u:x', 'refused', 'code_expired', NULL, 'lookup', NULL, 0, 0, NULL, 'k2', 200)`,
    ),
  ]);
  before = await rows(`SELECT ${COLUMNS} FROM scan_identifies ORDER BY id`);
  await applyD1Migrations(
    db,
    migrations.filter((m) => number(m) <= OWN),
  );
});

describe('0565 rebuilds scan_identifies', () => {
  it('keeps every row and column, with a null input hash', async () => {
    expect(before).toHaveLength(2);
    expect(await rows(`SELECT ${COLUMNS} FROM scan_identifies ORDER BY id`)).toEqual(before);
    expect(await rows('SELECT input_hash FROM scan_identifies')).toEqual([
      { input_hash: null },
      { input_hash: null },
    ]);
  });

  it('keeps the indexes and the trigger, and leaves no temp table', async () => {
    const names = (
      await rows<{ name: string }>(
        "SELECT name FROM sqlite_master WHERE tbl_name = 'scan_identifies' AND name NOT LIKE 'sqlite_%' ORDER BY name",
      )
    ).map((r) => r.name);
    expect(names).toEqual([
      'scan_identifies',
      'scan_identifies_actor',
      'scan_identifies_developer_no_live',
      'scan_identifies_org_at',
      'scan_identifies_pass',
    ]);
    expect(
      await rows("SELECT name FROM sqlite_master WHERE name LIKE 'scan_identifies_new%'"),
    ).toEqual([]);
  });

  it('scopes the key by org and mode, and lets a released key repeat', async () => {
    await db.batch([
      db.prepare(
        "INSERT INTO orgs (id, slug, name, status, created_at, updated_at) VALUES ('o2', 'o2', 'O', 'active', 1, 1)",
      ),
    ]);
    const add = (id: string, org: string, mode: string, key: string | null) =>
      db
        .prepare(
          `INSERT INTO scan_identifies (id, org_id, mode, actor_key, outcome, via, idempotency_key, at) VALUES ('${id}', '${org}', '${mode}', 's:sc', 'not_found', 'scan', ?, 1)`,
        )
        .bind(key)
        .run();
    await add('x1', 'o2', 'live', 'k1');
    await add('x2', 'o1', 'test', 'k1');
    await add('x3', 'o1', 'live', null);
    await add('x4', 'o1', 'live', null);
    await expect(add('x5', 'o2', 'live', 'k1')).rejects.toThrow();
  });
});
