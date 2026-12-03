// 0474 rebuilds platform_invitations again to widen two CHECKs (personal stands alone). The rebuild must keep every
// column of every row (0473 added five the first draft forgot), leave every index, trigger and child table as it was,
// and change only the table's own CHECK text.
import { describe, expect, it } from 'vitest';
import {
  dump,
  migratedBefore,
  migrationFile,
  read,
  withoutTriggers,
} from './wallet-instances-fixtures.ts';

const MIGRATION = '0474';
const file = read(migrationFile(MIGRATION));
const key = (r: string) => r.split('|').slice(0, 2).join('|');
const CHILDREN = ['platform_invitation_setups', 'idp_group_members', 'idp_invite_claims'];
type Db = ReturnType<typeof seeded>;
const rows = (db: Db, t: string) =>
  db.prepare(`SELECT * FROM ${t} ORDER BY rowid`).all() as Record<string, unknown>[];
const columns = (db: Db) =>
  (db.prepare('PRAGMA table_info(platform_invitations)').all() as { name: string }[]).map(
    (c) => c.name,
  );
const NEW_ORG = '{"name":"New Co","slug":"new-co","preset":"legacy"}';

function seeded() {
  const db = migratedBefore(MIGRATION);
  withoutTriggers(db, () => {
    const w = (sql: string) => db.exec(sql);
    w(`INSERT INTO users (id, primary_email, created_at) VALUES ('u1', 'u1@example.test', 1)`);
    w(
      `INSERT INTO orgs (id, slug, name, created_at, updated_at) VALUES ('o1', 'o-one', 'One', 1, 1), ('o2', 'o-two', 'Two', 1, 1)`,
    );
    w(
      `INSERT INTO idp_groups (key, kind, friendly_name, created_by, created_at) VALUES ('g_one', 'custom', 'One', 'u1', 1)`,
    );
    w(
      `INSERT INTO api_keys (id, name, prefix, key_hash, scopes, created_at, kind) VALUES ('k1', 'K', 'p1', 'h1', '[]', 1, 'platform')`,
    );
    w(`INSERT INTO org_invitations (id, org_id, email, roles, token_hash, created_at, expires_at, accepted_at) VALUES
      ('oi1', 'o1', 'org@example.test', '["read_only"]', 'ot1', 1, 99, NULL),
      ('oi2', 'o2', 'acc@example.test', '["org_admin"]', 'ot2', 1, 99, 6)`);
    w(`INSERT INTO platform_invitations (id, email, token_hash, groups, developer, created_by_user, created_by_key,
        created_at, expires_at, claim_until, revoked_at, accepted_at, accepted_subject, swept_at, personal,
        name, support, org_invitation_id, new_org, accepted_org_id) VALUES
      ('pi1', 'a@example.test', 't1', '["g_one"]', 0, 'u1', NULL, 1, 10, 20, NULL, NULL, NULL, NULL, 0, NULL, 0, NULL, NULL, NULL),
      ('pi2', 'b@example.test', 't2', '[]', 1, 'u1', NULL, 2, 10, 20, NULL, 5, 'sub-b', NULL, 1, 'Bea', 1, NULL, NULL, NULL),
      ('pi3', 'c@example.test', 't3', '["g_one"]', 0, NULL, 'k1', 3, 10, 20, 4, NULL, NULL, 30, 0, 'Cy', 0, NULL, NULL, NULL),
      ('pi4', 'org@example.test', 't4', '[]', 0, 'u1', NULL, 4, 10, 25, NULL, NULL, NULL, NULL, 0, 'Org Only', 0, 'oi1', NULL, NULL),
      ('pi5', 'new@example.test', 't5', '[]', 0, 'u1', NULL, 5, 10, 25, NULL, NULL, NULL, NULL, 1, 'New Org', 1, NULL, '${NEW_ORG}', NULL),
      ('pi6', 'acc@example.test', 't6', '[]', 0, 'u1', NULL, 6, 10, 25, NULL, 6, 'sub-acc', NULL, 0, 'Accepted', 0, 'oi2', NULL, 'o2')`);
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

function migrate(db: Db) {
  db.exec('BEGIN');
  db.exec(file);
  db.exec('COMMIT');
}

describe('0474 rebuild of platform_invitations', { timeout: 180_000 }, () => {
  it('names every column the table has before it, in both lists', () => {
    const before = columns(migratedBefore(MIGRATION));
    const lists =
      /INSERT INTO platform_invitations \(([^)]*)\)\s+SELECT ([\s\S]*?)\s+FROM _keep_/.exec(file);
    const split = (s: string) => s.split(',').map((c) => c.trim());
    expect(split(lists?.[1] ?? '')).toEqual(before);
    expect(split(lists?.[2] ?? '')).toEqual(before);
  });

  it('changes sqlite_master only in the table itself', () => {
    const db = seeded();
    const before = dump(db);
    migrate(db);
    const after = dump(db);
    expect(before.filter((r) => !after.includes(r)).map(key)).toEqual([
      'table|platform_invitations',
    ]);
    expect(after.filter((r) => !before.includes(r)).map(key)).toEqual([
      'table|platform_invitations',
    ]);
  });

  it('keeps every column of every row, the children and every foreign key', () => {
    const db = seeded();
    const old = rows(db, 'platform_invitations');
    expect(old).toHaveLength(6);
    const children = CHILDREN.map((t) => rows(db, t));
    migrate(db);
    expect(rows(db, 'platform_invitations')).toEqual(old);
    expect(CHILDREN.map((t) => rows(db, t))).toEqual(children);
    expect(db.prepare('PRAGMA foreign_key_check').all()).toEqual([]);
    expect(db.prepare("SELECT name FROM sqlite_master WHERE name LIKE '_keep_%'").all()).toEqual(
      [],
    );
  });

  it('now accepts personal alone and keeps the guards live', () => {
    const db = seeded();
    migrate(db);
    db.exec(`INSERT INTO platform_invitations (id, email, token_hash, groups, developer, created_by_user, created_at,
      expires_at, claim_until, personal) VALUES ('pi9', 'p@example.test', 't9', '[]', 0, 'u1', 9, 10, 20, 1)`);
    expect(() => db.exec("UPDATE platform_invitations SET email = 'x' WHERE id = 'pi4'")).toThrow(
      /immutable/,
    );
    expect(() => db.exec("DELETE FROM platform_invitations WHERE id = 'pi2'")).toThrow(/immutable/);
  });
});
