import { applyD1Migrations } from 'cloudflare:test';
import { env } from 'cloudflare:workers';
import { beforeAll, describe, expect, it } from 'vitest';

type Migration = { name: string; queries: string[] };
const migrations = (env as unknown as { TEST_MIGRATIONS: Migration[] }).TEST_MIGRATIONS;
const number = (m: Migration) => Number.parseInt(m.name.slice(0, 4), 10);
const db = (env as unknown as Record<string, D1Database>).KEYSET_TEST_DB_30 as D1Database;

const all = async (sql: string) =>
  (await db.prepare(sql).all()).results as Record<string, unknown>[];
const objects = async () =>
  Object.fromEntries(
    (
      await all("SELECT type, name, sql FROM sqlite_master WHERE name NOT LIKE '\\_%' ESCAPE '\\'")
    ).map((r) => [`${r.type}|${r.name}`, r.sql as string | null]),
  );
const REBUILT = ['platform_role_grants', 'idp_target_state', 'idp_drift'];
const owned = async () =>
  (
    await all(
      `SELECT type, name FROM sqlite_master WHERE type IN ('index','trigger') AND tbl_name IN (${REBUILT.map((t) => `'${t}'`).join()}) AND sql IS NOT NULL`,
    )
  )
    .map((r) => `${r.type}|${r.name}`)
    .toSorted();

const SEED = [
  `INSERT INTO users (id, name, primary_email, created_at) VALUES ('u1', 'U', 'u1@example.test', 1)`,
  `INSERT INTO users (id, name, primary_email, created_at) VALUES ('a1', 'A', 'a1@example.test', 1)`,
  `INSERT INTO platform_role_grants (id, user_id, role, granted_by, created_at) VALUES ('g1', 'u1', 'developer', 'a1', 5)`,
  `INSERT INTO platform_role_grants (id, user_id, role, granted_by, created_at, revoked_at, revoked_by) VALUES ('g2', 'u1', 'support', 'a1', 6, 9, 'a1')`,
  `INSERT INTO idp_target_state (subject, target, user_id, observed, presence, held_at) VALUES ('s1', 'developer', 'u1', 1, 'passbook', 7)`,
  `INSERT INTO idp_target_state (subject, target) VALUES ('s1', 'g:agency')`,
  `INSERT INTO idp_drift (id, run_id, subject, target, kind, found_at) VALUES ('d1', 'r1', 's1', 'console', 'missing', 8)`,
  `INSERT INTO platform_invitations (id, email, token_hash, groups, developer, created_by_user, created_at, expires_at, claim_until)
   VALUES ('i1', 'x@example.test', 'th1', '[]', 1, 'a1', 1, 100, 200)`,
];

let objectsBefore: Record<string, string | null>;
let ownedBefore: string[];

beforeAll(async () => {
  await applyD1Migrations(
    db,
    migrations.filter((m) => number(m) < 356),
  );
  for (const sql of SEED) await db.prepare(sql).run();
  objectsBefore = await objects();
  ownedBefore = await owned();
  await applyD1Migrations(
    db,
    migrations.filter((m) => number(m) <= 356),
  );
});

describe('0356 widens the role CHECKs', () => {
  it('keeps every row of the rebuilt tables', async () => {
    expect(await all('SELECT * FROM platform_role_grants ORDER BY id')).toMatchObject([
      { id: 'g1', role: 'developer', revoked_at: null },
      { id: 'g2', role: 'support', revoked_at: 9, revoked_by: 'a1' },
    ]);
    expect(
      await all('SELECT subject, target, presence, held_at FROM idp_target_state ORDER BY target'),
    ).toEqual([
      { subject: 's1', target: 'developer', presence: 'passbook', held_at: 7 },
      { subject: 's1', target: 'g:agency', presence: 'none', held_at: null },
    ]);
    expect(await all('SELECT id, kind FROM idp_drift')).toEqual([{ id: 'd1', kind: 'missing' }]);
    expect(await all('SELECT id, developer, personal FROM platform_invitations')).toEqual([
      { id: 'i1', developer: 1, personal: 0 },
    ]);
  });

  it('keeps every index and trigger of the rebuilt tables, and adds only the reserved-key trigger', async () => {
    expect(await owned()).toEqual(ownedBefore);
    const after = await objects();
    const keys = new Set([...Object.keys(objectsBefore), ...Object.keys(after)]);
    const changed = [...keys].filter((k) => objectsBefore[k] !== after[k]).toSorted();
    expect(changed).toEqual([
      'table|idp_drift',
      'table|idp_target_state',
      'table|platform_invitations',
      'table|platform_role_grants',
      'trigger|idp_groups_reserved_personal',
      'trigger|platform_invitations_immutable',
    ]);
  });

  it('accepts personal and still guards the copied history', async () => {
    await db
      .prepare(
        `INSERT INTO platform_role_grants (id, user_id, role, granted_by, created_at) VALUES ('g3', 'u1', 'personal', 'a1', 10)`,
      )
      .run();
    await expect(
      db.prepare(`DELETE FROM platform_role_grants WHERE id = 'g1'`).run(),
    ).rejects.toThrow(/immutable platform role grant/);
    await expect(
      db
        .prepare(
          `INSERT INTO platform_role_grants (id, user_id, role, granted_by, created_at) VALUES ('g4', 'u1', 'personal', 'a1', 11)`,
        )
        .run(),
    ).rejects.toThrow(/UNIQUE/);
  });
});
