// 0473 rebuilds platform_invitations (name, support and an org). These tests hold the rebuild to its promise: the
// whole sqlite_master differs only in the listed objects, every row comes back unchanged with the new columns at
// their defaults, the three child tables and their triggers are untouched, and every foreign key still holds.
// The new CHECKs and triggers: src/worker/modules/idp/invitations/repo-platform-schema.test.ts.
import { describe, expect, it } from 'vitest';
import {
  dump,
  migratedBefore,
  migrationFile,
  read,
  withoutTriggers,
} from './wallet-instances-fixtures.ts';

const file = read(migrationFile('0473'));
const rebuild = /-- rebuild:begin\n([\s\S]*?)-- rebuild:end/.exec(file)?.[1] ?? '';
const key = (r: string) => r.split('|').slice(0, 2).join('|');

/** Rewritten by the rebuild: the table and the two guards that learn the new columns. */
const REPLACED = [
  'table|platform_invitations',
  'trigger|platform_invitations_immutable',
  'trigger|platform_invitations_no_replace',
];
const ADDED = [
  'index|platform_invitations_accepted_org',
  'index|platform_invitations_new_org_slug',
  'index|sqlite_autoindex_platform_invitations_3',
  'trigger|platform_invitations_accepted_org',
  'trigger|platform_invitations_org_valid',
];
const CHILDREN = ['platform_invitation_setups', 'idp_group_members', 'idp_invite_claims'];
const OLD_COLUMNS = [
  'id',
  'email',
  'token_hash',
  'groups',
  'developer',
  'created_by_user',
  'created_by_key',
  'created_at',
  'expires_at',
  'claim_until',
  'revoked_at',
  'accepted_at',
  'accepted_subject',
  'swept_at',
  'personal',
];

function seeded() {
  const db = migratedBefore('0443');
  withoutTriggers(db, () => {
    const w = (sql: string) => db.exec(sql);
    w(`INSERT INTO users (id, primary_email, created_at) VALUES ('u1', 'u1@example.test', 1)`);
    w(
      `INSERT INTO idp_groups (key, kind, friendly_name, created_by, created_at) VALUES ('g_one', 'custom', 'One', 'u1', 1)`,
    );
    w(
      `INSERT INTO api_keys (id, name, prefix, key_hash, scopes, created_at, kind) VALUES ('k1', 'K', 'p1', 'h1', '[]', 1, 'platform')`,
    );
    w(`INSERT INTO platform_invitations (id, email, token_hash, groups, developer, created_by_user, created_by_key,
        created_at, expires_at, claim_until, revoked_at, accepted_at, accepted_subject, swept_at, personal) VALUES
      ('pi1', 'a@example.test', 't1', '["g_one"]', 0, 'u1', NULL, 1, 10, 20, NULL, NULL, NULL, NULL, 0),
      ('pi2', 'b@example.test', 't2', '[]', 1, 'u1', NULL, 2, 10, 20, NULL, 5, 'sub-b', NULL, 1),
      ('pi3', 'c@example.test', 't3', '["g_one"]', 0, NULL, 'k1', 3, 10, 20, 4, NULL, NULL, 30, 0),
      ('pi4', 'd@example.test', 't4', '[]', 1, 'u1', NULL, 4, 10, 25, NULL, NULL, NULL, 26, 0)`);
    w(
      `INSERT INTO platform_invitation_setups (idp_token_id, invitation_id, created_at, expires_at) VALUES ('s1', 'pi1', 1, 9)`,
    );
    w(`INSERT INTO idp_group_members (id, group_key, subject, user_id, source, platform_invitation_id, created_at)
      VALUES ('m1', 'g_one', 'sub-b', 'u1', 'invitation', 'pi2', 5)`);
    w(`INSERT INTO idp_invite_claims (id, platform_invitation_id, subject, created_at, claim_until)
      VALUES ('c1', 'pi1', 'sub-a', 1, 9)`);
  });
  return db;
}

/** As D1 applies a migration: one transaction, so the deferred foreign keys are checked at the commit. */
function migrate(db: ReturnType<typeof seeded>) {
  db.exec('BEGIN');
  db.exec(file);
  db.exec('COMMIT');
}

const rows = (db: ReturnType<typeof seeded>, t: string, cols = '*') =>
  db.prepare(`SELECT ${cols} FROM ${t} ORDER BY rowid`).all() as Record<string, unknown>[];

describe('0443 rebuild of platform_invitations', () => {
  it('copies to _keep_, drops, restores, and recreates the guards after the rows', () => {
    expect(rebuild).toContain(
      'CREATE TABLE _keep_platform_invitations AS SELECT * FROM platform_invitations;',
    );
    expect(rebuild).toContain('DROP TABLE _keep_platform_invitations;');
    expect(rebuild).toContain('PRAGMA defer_foreign_keys = ON;');
    const restored = rebuild.indexOf('DROP TABLE _keep_platform_invitations;');
    for (const m of rebuild.matchAll(/CREATE (?:UNIQUE )?(?:INDEX|TRIGGER) /g))
      expect(m.index).toBeGreaterThan(restored);
  });

  it('changes sqlite_master only in the listed objects', () => {
    const db = seeded();
    const before = dump(db);
    migrate(db);
    const after = dump(db);
    const gone = before.filter((r) => !after.includes(r)).map(key);
    const fresh = after.filter((r) => !before.includes(r)).map(key);
    expect(gone.sort()).toEqual([...REPLACED].sort());
    expect(fresh.sort()).toEqual([...REPLACED, ...ADDED].sort());
    for (const t of CHILDREN)
      expect(after.filter((r) => r.split('|')[2] === t)).toEqual(
        before.filter((r) => r.split('|')[2] === t),
      );
  });

  it('keeps every row, with the new columns at their defaults, and every foreign key', () => {
    const db = seeded();
    const old = rows(db, 'platform_invitations', OLD_COLUMNS.join(', '));
    const children = CHILDREN.map((t) => rows(db, t));
    migrate(db);
    expect(rows(db, 'platform_invitations', OLD_COLUMNS.join(', '))).toEqual(old);
    expect(
      rows(
        db,
        'platform_invitations',
        'name, support, org_invitation_id, new_org, accepted_org_id',
      ),
    ).toEqual(
      old.map(() => ({
        name: null,
        support: 0,
        org_invitation_id: null,
        new_org: null,
        accepted_org_id: null,
      })),
    );
    expect(CHILDREN.map((t) => rows(db, t))).toEqual(children);
    expect(db.prepare('PRAGMA foreign_key_check').all()).toEqual([]);
    expect(db.prepare("SELECT name FROM sqlite_master WHERE name LIKE '_keep_%'").all()).toEqual(
      [],
    );
  });

  it('keeps the guards live on the copied rows', () => {
    const db = seeded();
    migrate(db);
    expect(() => db.exec("UPDATE platform_invitations SET email = 'x' WHERE id = 'pi1'")).toThrow(
      /immutable/,
    );
    expect(() => db.exec("DELETE FROM platform_invitations WHERE id = 'pi2'")).toThrow(/immutable/);
    db.exec("UPDATE platform_invitations SET revoked_at = 9 WHERE id = 'pi1'");
    expect(db.prepare('SELECT subject FROM idp_dirty ORDER BY subject').all()).toEqual([
      { subject: 'sub-a' },
    ]);
  });
});
