// 0314: the managed-row dedupe runs before the unique index, and the identity_runs rebuild changes only the target_type CHECK and one column.
import { readdirSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { describe, expect, it } from 'vitest';

const dir = resolve(import.meta.dirname, '../migrations');
const sql0314 = readFileSync(resolve(dir, '0421_identities_brands.sql'), 'utf8');
const rebuild = /-- rebuild:begin\n([\s\S]*?)-- rebuild:end/.exec(sql0314)?.[1] ?? '';
const before0314 = readdirSync(dir)
  .filter((n) => n.endsWith('.sql') && n < '0421')
  .sort();

function migrated(): DatabaseSync {
  const db = new DatabaseSync(':memory:');
  for (const name of before0314) db.exec(readFileSync(resolve(dir, name), 'utf8'));
  return db;
}

const org = (db: DatabaseSync, id: string) =>
  db.exec(
    `INSERT INTO orgs (id, slug, name, status, created_at, updated_at) VALUES ('${id}', '${id}', '${id}', 'active', 1, 1)`,
  );
const managed = (db: DatabaseSync, id: string, orgId: string, createdAt: number, cert: boolean) =>
  db.exec(
    `INSERT INTO signing_identities (id, org_id, label, pass_type_identifier, team_identifier, source, env_prefix, is_default, issuing, created_at, provenance, rotation, cert_pem)
     VALUES ('${id}', '${orgId}', '${id}', 'pass.mobile.passbook.${id}', 'T', 'env', 'P', 0, 1, ${createdAt}, 'managed', 'auto', ${cert ? "'PEM'" : 'NULL'})`,
  );
const run = (db: DatabaseSync, id: string, orgId: string, targetId: string, state: string) =>
  db.exec(
    `INSERT INTO identity_runs (id, org_id, provider, kind, target_type, target_id, state, created_at, updated_at)
     VALUES ('${id}', '${orgId}', 'apple', 'provision', 'org', '${targetId}', '${state}', 1, 2)`,
  );
const rows = (db: DatabaseSync) =>
  db.prepare('SELECT id, issuing, retired_at FROM signing_identities ORDER BY id').all() as {
    id: string;
    issuing: number;
    retired_at: number | null;
  }[];

describe('0314 dedupe', () => {
  it('keeps the issued row, then the oldest, then the lowest id; cancels open runs; builds the index; is idempotent', () => {
    const db = migrated();
    db.exec('PRAGMA foreign_keys = ON');
    org(db, 'o1');
    org(db, 'o2');
    org(db, 'o3');
    // o1: an issued row (created last) beats two pending ones; o2: tie on created_at, lowest id wins; o3: a single row.
    managed(db, 'a-pending-early', 'o1', 1, false);
    managed(db, 'b-pending', 'o1', 5, false);
    managed(db, 'c-issued', 'o1', 9, true);
    managed(db, 'y-tie', 'o2', 4, false);
    managed(db, 'x-tie', 'o2', 4, false);
    managed(db, 'solo', 'o3', 3, false);
    run(db, 'r1', 'o1', 'o1', 'waiting');
    run(db, 'r3', 'o3', 'o3', 'waiting');
    run(db, 'r1-done', 'o1', 'o1', 'succeeded');
    db.exec(sql0314);
    const got = rows(db);
    expect(got.filter((r) => r.retired_at === null).map((r) => r.id)).toEqual([
      'c-issued',
      'solo',
      'x-tie',
    ]);
    expect(got.find((r) => r.id === 'a-pending-early')).toEqual({
      id: 'a-pending-early',
      issuing: 0,
      retired_at: 1,
    });
    const state = (id: string) =>
      db.prepare('SELECT state, error_code FROM identity_runs WHERE id = ?').get(id);
    expect(state('r1')).toEqual({ state: 'cancelled', error_code: 'MIGRATION_0314' });
    expect(state('r3')).toEqual({ state: 'waiting', error_code: null });
    expect(state('r1-done')).toEqual({ state: 'succeeded', error_code: null });
    expect(
      db.prepare("SELECT 1 FROM sqlite_master WHERE name = 'signing_identities_one_managed'").get(),
    ).toBeTruthy();
    expect(() => managed(db, 'second', 'o3', 8, false)).toThrow(/UNIQUE/);
    // A second pass of the dedupe statements changes nothing.
    const first = JSON.stringify(rows(db));
    db.exec(
      sql0314.slice(
        sql0314.indexOf('UPDATE identity_runs'),
        sql0314.indexOf('CREATE UNIQUE INDEX'),
      ),
    );
    expect(JSON.stringify(rows(db))).toBe(first);
  });

  it('keeps the org default over an older issued row', () => {
    const db = migrated();
    db.exec('PRAGMA foreign_keys = ON');
    org(db, 'o1');
    managed(db, 'a-old', 'o1', 1, true);
    managed(db, 'z-default', 'o1', 9, false);
    db.exec("UPDATE orgs SET default_identity_id = 'z-default' WHERE id = 'o1'");
    db.exec(sql0314);
    expect(
      rows(db)
        .filter((r) => r.retired_at === null)
        .map((r) => r.id),
    ).toEqual(['z-default']);
  });

  it('refuses reopening, changing the brand and a brand of another org', () => {
    const db = migrated();
    db.exec(sql0314);
    db.exec('PRAGMA foreign_keys = ON');
    org(db, 'o1');
    org(db, 'o2');
    for (const [id, o] of [
      ['b1', 'o1'],
      ['b2', 'o1'],
      ['bx', 'o2'],
    ])
      db.exec(
        `INSERT INTO brands (id, org_id, name, created_at, updated_at) VALUES ('${id}', '${o}', 'B', 1, 1)`,
      );
    const runBrand = (brand: string) =>
      db.exec(
        `INSERT INTO identity_runs (id, org_id, brand_id, provider, kind, target_type, target_id, state, created_at, updated_at)
         VALUES ('r-${brand}', 'o1', '${brand}', 'apple', 'provision', 'brand', '${brand}', 'queued', 1, 1)`,
      );
    runBrand('b1');
    expect(() => runBrand('bx')).toThrow(/BRAND_ORG_MISMATCH/);
    managed(db, 'i1', 'o1', 1, true);
    db.exec("UPDATE signing_identities SET brand_id = 'b1' WHERE id = 'i1'");
    expect(() => db.exec("UPDATE signing_identities SET brand_id = 'b2' WHERE id = 'i1'")).toThrow(
      /IDENTITY_BRAND_FIXED/,
    );
    expect(() =>
      db.exec(
        "INSERT INTO signing_identities (id, org_id, brand_id, label, pass_type_identifier, team_identifier, source, env_prefix, created_at) VALUES ('z', 'o1', 'bx', 'z', 'pass.z', 'T', 'env', 'P', 1)",
      ),
    ).toThrow(/BRAND_ORG_MISMATCH/);
    db.exec("UPDATE signing_identities SET issuing = 0, retired_at = 5 WHERE id = 'i1'");
    expect(() => db.exec("UPDATE signing_identities SET issuing = 1 WHERE id = 'i1'")).toThrow(
      /IDENTITY_RETIRED/,
    );
    expect(() => db.exec("UPDATE signing_identities SET retired_at = 6 WHERE id = 'i1'")).toThrow(
      /IDENTITY_RETIRED/,
    );
  });
});

type Master = { type: string; name: string; sql: string | null };
const dump = (db: DatabaseSync) =>
  (
    db.prepare('SELECT type, name, sql FROM sqlite_master ORDER BY type, name').all() as Master[]
  ).map((r) => `${r.type}|${r.name}|${r.sql}`);
const cols = (db: DatabaseSync) =>
  (db.prepare('PRAGMA table_info(identity_runs)').all() as { name: string }[]).map((c) => c.name);

describe('0314 rebuild of identity_runs', () => {
  it('adds brand_id and the brand target; every other object and row is unchanged', () => {
    const db = migrated();
    db.exec('PRAGMA foreign_keys = ON');
    org(db, 'o1');
    run(db, 'r1', 'o1', 'o1', 'waiting');
    db.exec(
      "UPDATE identity_runs SET lease_until = 77, external_ref = '{\"a\":1}' WHERE id = 'r1'",
    );
    const oldCols = cols(db);
    const was = dump(db);
    const kept = db.prepare('SELECT * FROM identity_runs').all();
    db.exec('BEGIN');
    db.exec(rebuild);
    expect(db.prepare('PRAGMA foreign_key_check').all()).toEqual([]);
    db.exec('COMMIT');
    expect(cols(db)).toEqual([...oldCols, 'brand_id']);
    expect(db.prepare('SELECT * FROM identity_runs').all()).toEqual(
      kept.map((r) => ({ ...r, brand_id: null })),
    );
    const now = dump(db);
    const changed = now
      .filter((r) => !was.includes(r))
      .map((r) => r.split('|').slice(0, 2).join('|'));
    expect(changed.sort()).toEqual(['index|identity_runs_brand', 'table|identity_runs']);
    expect(was.filter((r) => !now.includes(r)).map((r) => r.split('|')[1])).toEqual([
      'identity_runs',
    ]);
    for (const name of [
      'identity_runs_one_open',
      'identity_runs_org',
      'identity_runs_target',
      'identity_runs_created_by',
      'identity_runs_developer_no_live',
    ])
      expect(
        now.some((r) =>
          r.startsWith(`${name.includes('developer') ? 'trigger' : 'index'}|${name}|`),
        ),
      ).toBe(true);
    const table = now.find((r) => r.startsWith('table|identity_runs|')) ?? '';
    expect(table).toContain("'org', 'brand'");
    const insert = (target: string) =>
      db.exec(
        `INSERT INTO identity_runs (id, org_id, provider, kind, target_type, target_id, state, created_at, updated_at) VALUES ('n${target}', 'o1', 'apple', 'provision', '${target}', 'b', 'queued', 1, 1)`,
      );
    insert('brand');
    expect(() => insert('nope')).toThrow(/CHECK/);
    // The open-run unique index still holds.
    expect(() =>
      db.exec(
        "INSERT INTO identity_runs (id, org_id, provider, kind, target_type, target_id, state, created_at, updated_at) VALUES ('dup', 'o1', 'apple', 'provision', 'brand', 'b', 'queued', 1, 1)",
      ),
    ).toThrow(/UNIQUE/);
  });
});
