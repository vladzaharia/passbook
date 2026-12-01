// 0424 rebuilds wallet_provider_accounts to add brand_id and swap the inline UNIQUE (org_id, mode, provider) for a
// brand-aware unique index. Everything else must come through unchanged: every trigger, the other index, the
// UNIQUE (id, org_id, mode, provider) FK target, rows and children.
import { readdirSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { describe, expect, it } from 'vitest';

const migrations = resolve(import.meta.dirname, '../migrations');
const OLD_UNIQUE = '  UNIQUE (org_id, mode, provider),\n';
const NEW_COLUMN = '  brand_id TEXT REFERENCES brands(id),\n';

const before0424 = readdirSync(migrations)
  .filter((n) => n.endsWith('.sql') && n < '0424')
  .sort();
const sql = readFileSync(resolve(migrations, '0424_wallet_brands.sql'), 'utf8');
const rebuild = /-- rebuild:begin\n([\s\S]*?)-- rebuild:end/.exec(sql)?.[1] ?? '';

type Master = { type: string; name: string; tbl_name: string; sql: string | null };
const dump = (db: DatabaseSync) =>
  (
    db
      .prepare('SELECT type, name, tbl_name, sql FROM sqlite_master ORDER BY type, name')
      .all() as Master[]
  ).map((r) => `${r.type}|${r.name}|${r.tbl_name}|${r.sql}`);

function migrated(): DatabaseSync {
  const db = new DatabaseSync(':memory:');
  for (const name of before0424) db.exec(readFileSync(resolve(migrations, name), 'utf8'));
  return db;
}

function seed(db: DatabaseSync) {
  db.exec('PRAGMA foreign_keys = ON');
  for (const o of ['o1', 'o2']) {
    db.exec(
      `INSERT INTO orgs (id, slug, name, status, created_at, updated_at) VALUES ('${o}', '${o}', 'O', 'active', 1, 1)`,
    );
  }
  for (const [id, mode, provider] of [
    ['a1', 'live', 'google'],
    ['a2', 'test', 'google'],
    ['a3', 'live', 'samsung'],
  ]) {
    db.exec(
      `INSERT INTO wallet_provider_accounts (id, org_id, mode, provider, created_at, updated_at) VALUES ('${id}', 'o1', '${mode}', '${provider}', 1, 1)`,
    );
  }
  db.exec(
    `INSERT INTO wallet_provider_credentials (id, account_id, org_id, mode, provider, kek_version, iv, wrapped_dek, ciphertext, created_at)
     VALUES ('c1', 'a1', 'o1', 'live', 'google', 1, x'00', x'00', x'00', 1)`,
  );
}

describe('0317 rebuild of wallet_provider_accounts', () => {
  it('changes only the brand column and the unique index: all else is identical', () => {
    expect(rebuild).toContain('DROP TABLE wallet_provider_accounts');
    const db = migrated();
    const before = dump(db);
    db.exec('BEGIN');
    db.exec(rebuild);
    db.exec('COMMIT');
    const after = dump(db);
    const added = after.filter((row) => !before.includes(row));
    const removed = before.filter((row) => !after.includes(row));
    const was = before.find((row) => row.startsWith('table|wallet_provider_accounts|'));
    expect(was).toContain(OLD_UNIQUE);
    expect(added.map((row) => row.split('|').slice(0, 2).join('|')).sort()).toEqual([
      'index|wallet_provider_accounts_scope',
      'table|wallet_provider_accounts',
    ]);
    expect(added.find((row) => row.startsWith('table|'))).toBe(
      was?.replace(OLD_UNIQUE, NEW_COLUMN),
    );
    // The inline UNIQUE's autoindex is gone; every trigger and the other index are byte-identical.
    expect(removed.map((row) => row.split('|').slice(0, 2).join('|')).sort()).toEqual([
      'index|sqlite_autoindex_wallet_provider_accounts_3',
      'table|wallet_provider_accounts',
    ]);
    expect(after.filter((row) => row.startsWith('trigger|')).length).toBe(
      before.filter((row) => row.startsWith('trigger|')).length,
    );
  });

  it('keeps rows, passes the foreign key check, and allows one brand row per (org, mode, provider)', () => {
    const db = migrated();
    seed(db);
    const rows = () => db.prepare('SELECT * FROM wallet_provider_accounts ORDER BY id').all();
    const before = rows();
    db.exec('BEGIN');
    db.exec(sql);
    expect(db.prepare('PRAGMA foreign_key_check').all()).toEqual([]);
    db.exec('COMMIT');
    expect(rows()).toEqual(before.map((row) => ({ ...row, brand_id: null })));
    expect(db.prepare('SELECT id, account_id FROM wallet_provider_credentials').all()).toEqual([
      { id: 'c1', account_id: 'a1' },
    ]);
    db.exec(
      `INSERT INTO brands (id, org_id, name, created_at, updated_at) VALUES ('b1', 'o1', 'B', 1, 1), ('b2', 'o2', 'B', 1, 1)`,
    );
    const insert = (id: string, org: string, brand: string | null) =>
      db
        .prepare(
          `INSERT INTO wallet_provider_accounts (id, org_id, brand_id, mode, provider, created_at, updated_at) VALUES (?, ?, ?, 'live', 'google', 1, 1)`,
        )
        .run(id, org, brand);
    insert('x1', 'o1', 'b1');
    expect(() => insert('x2', 'o1', 'b1')).toThrow(/UNIQUE constraint failed/);
    expect(() => insert('x3', 'o1', null)).toThrow(/UNIQUE constraint failed/);
    expect(() => insert('x4', 'o1', 'b2')).toThrow(/BRAND_ORG_MISMATCH/);
    expect(() =>
      db.prepare(`UPDATE wallet_provider_accounts SET brand_id = NULL WHERE id = 'x1'`).run(),
    ).toThrow(/immutable/);
  });
});
