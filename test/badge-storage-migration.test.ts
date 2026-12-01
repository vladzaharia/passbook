import { applyD1Migrations } from 'cloudflare:test';
import { env } from 'cloudflare:workers';
import { beforeAll, describe, expect, it } from 'vitest';
import { PRE_0297_SEED } from './scanner-device-kinds-seed.ts';

type Migration = { name: string; queries: string[] };
const migrations = (env as unknown as { TEST_MIGRATIONS: Migration[] }).TEST_MIGRATIONS;
const number = (m: Migration) => Number.parseInt(m.name.slice(0, 4), 10);
const db = (env as unknown as Record<string, D1Database>).KEYSET_TEST_DB_29 as D1Database;

const rows = async <T>(sql: string, ...binds: unknown[]) =>
  (
    await db
      .prepare(sql)
      .bind(...binds)
      .all<T>()
  ).results;
const schema = async () =>
  new Map(
    (
      await rows<{ k: string; sql: string | null }>(
        `SELECT type || '|' || name AS k, sql FROM sqlite_master
         WHERE name NOT LIKE '_cf_%' AND name NOT LIKE 'sqlite_%' AND name <> 'd1_migrations'`,
      )
    ).map((r) => [r.k, r.sql]),
  );

// Orgs, signing identity, template, user, a pass, a staff member with a PIN, a tag bound to the pass, a phone bound to the staff member.
const SEED = [
  ...PRE_0297_SEED.slice(0, 7),
  ...PRE_0297_SEED.filter((s) => /INTO (nfc_tags|tag_bindings)/.test(s)),
  `INSERT INTO scanners (id, org_id, mode, kind, device_role, name, settings, time_zone, created_at, updated_at, token_prefix, token_hash, staff_id, staff_since)
   VALUES ('phone', 'o1', 'live', 'device', 'scan', 'phone', '{}', 'America/Los_Angeles', 1, 1, 'tp1', 'th1', 'st1', 1)`,
];
const TABLES = ['orgs', 'passes', 'scan_staff', 'scanners', 'tag_bindings'] as const;

let before: Map<string, string | null>;
let rowsBefore: Record<string, Record<string, unknown>[]>;
const dump = async () =>
  Object.fromEntries(
    await Promise.all(
      TABLES.map(async (t) => [
        t,
        await rows<Record<string, unknown>>(`SELECT * FROM ${t} ORDER BY rowid`),
      ]),
    ),
  );

beforeAll(async () => {
  await applyD1Migrations(
    db,
    migrations.filter((m) => number(m) < 393),
  );
  for (const sql of SEED) await db.prepare(sql).run();
  before = await schema();
  rowsBefore = await dump();
  await applyD1Migrations(
    db,
    migrations.filter((m) => number(m) <= 393),
  );
});

describe('0393 on a database with staff, passes and bindings', () => {
  it('changes only scan_staff, and adds tables, indexes and triggers', async () => {
    const after = await schema();
    const changed = [...after.keys()].filter((k) => before.get(k) !== after.get(k));
    const removed = [...before.keys()].filter((k) => !after.has(k));
    expect(removed).toEqual([]);
    expect(changed.filter((k) => before.has(k))).toEqual(['table|scan_staff']);
    const added = changed.filter((k) => !before.has(k));
    expect(added.filter((k) => !/^(table|index|trigger)\|/.test(k))).toEqual([]);
    expect(added).toContain('table|scan_staff_badges');
    expect(added).toContain('table|scan_badge_challenges');
  });

  it('adds only the three badge columns to scan_staff', async () => {
    const columns = async () =>
      (await rows<{ name: string }>('SELECT name FROM pragma_table_info(?)', 'scan_staff')).map(
        (r) => r.name,
      );
    const names = await columns();
    expect(names.filter((n) => n.startsWith('badge_')).toSorted()).toEqual([
      'badge_pin_hash',
      'badge_pin_mac_version',
      'badge_pin_set_at',
    ]);
  });

  it('keeps every existing row, with the new columns empty and no epoch moved', async () => {
    const after = await dump();
    for (const t of TABLES) expect(after[t]).toHaveLength(rowsBefore[t]?.length ?? -1);
    const [staff] = await rows<Record<string, unknown>>(
      "SELECT * FROM scan_staff WHERE id = 'st1'",
    );
    expect(staff).toMatchObject({
      badge_pin_hash: null,
      badge_pin_set_at: null,
      badge_pin_mac_version: null,
    });
    for (const t of ['orgs', 'passes', 'scanners', 'tag_bindings'] as const)
      expect(after[t]).toEqual(rowsBefore[t]);
    const old = rowsBefore.scan_staff?.[0] ?? {};
    const now = after.scan_staff?.[0] ?? {};
    for (const [k, v] of Object.entries(old)) expect(now[k], k).toEqual(v);
  });

  it('starts with no links and no challenges', async () => {
    expect((await rows<{ n: number }>('SELECT count(*) AS n FROM scan_staff_badges'))[0]?.n).toBe(
      0,
    );
    expect(
      (await rows<{ n: number }>('SELECT count(*) AS n FROM scan_badge_challenges'))[0]?.n,
    ).toBe(0);
  });

  it('has triggers that read no clock', async () => {
    const triggers = await rows<{ name: string; sql: string }>(
      `SELECT name, sql FROM sqlite_master WHERE type = 'trigger'
       AND (name LIKE 'scan_staff_badges_%' OR name LIKE 'settings_badges_%' OR name = 'passes_holder_ends_badge')`,
    );
    expect(triggers.length).toBeGreaterThanOrEqual(10);
    for (const t of triggers)
      expect(t.sql, t.name).not.toMatch(/strftime|unixepoch|'now'|current_timestamp|random\(/i);
  });
});
