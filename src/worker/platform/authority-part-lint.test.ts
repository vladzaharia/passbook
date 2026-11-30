// Shapes that once passed the part lints with no tenant tie, and real statements that must keep passing.
import { describe, expect, it } from 'vitest';
import { credentialRefKeysetInitializeStmt } from '../modules/passes/repo-credential-keyset.ts';
import { payloadPart } from '../modules/passes/repo-credential-transfer-payload.ts';
import { versionStatementSql } from '../modules/templates/repo.ts';
import { versionHashesSql } from '../modules/templates/repo-version-hashes.ts';
import { sourcePinSql } from '../modules/wallet-providers/repo-account-source.ts';
import { codeOf } from './authority-ext-fixtures.ts';
import { buildPart, type GrantPart, readPart, writePart } from './authority-include.ts';
import type { GrantScope } from './authority-principal.ts';
import type { SqlValue } from './db.ts';
import { splitRaceTag } from './race-tag.ts';

const OVERRIDE = 'GRANT_SCOPE_OVERRIDE';
const params = (sql: string): SqlValue[] => [...sql.matchAll(/\?/g)].map((_, i) => `p${i}`);
const lint = (part: GrantPart, scope: GrantScope = 'org_mode', holder = false) =>
  codeOf(() => buildPart('g1', scope, part, { holder, onWrite: () => {} }));
const write = (sql: string, scope: GrantScope = 'org_mode') =>
  lint(writePart(sql, params(sql)), scope);
const read = (sql: string, scope: GrantScope = 'org_mode') =>
  lint(readPart(sql, params(sql)), scope);

describe('a write tie is on the target, at its own level', () => {
  it('refuses a tenant term that sits in a subquery', () => {
    expect(
      write(
        'UPDATE broadcasts SET state = ? WHERE {grant} AND EXISTS (SELECT 1 FROM broadcasts WHERE org_id = {org} AND mode = {mode})',
      ),
    ).toBe(OVERRIDE);
    expect(
      write(
        'UPDATE registrations SET push_token = ? WHERE {grant} AND EXISTS (SELECT 1 FROM passes p JOIN registrations x ON x.pass_id = p.id WHERE p.org_id = {org} AND p.mode = {mode} AND p.id = pass_id)',
      ),
    ).toBe(OVERRIDE);
  });

  it('accepts the target tied at top level', () => {
    expect(
      write('UPDATE broadcasts SET state = ? WHERE org_id = {org} AND mode = {mode} AND {grant}'),
    ).toBeNull();
    expect(
      write(
        'UPDATE registrations SET push_token = ? WHERE pass_id IN (SELECT p.id FROM passes p WHERE p.id = ? AND p.org_id = {org} AND p.mode = {mode}) AND {grant}',
      ),
    ).toBeNull();
  });

  const tied = 'p.org_id = {org} AND p.mode = {mode}';
  it('accepts an EXISTS on a tied parent correlated to the target', () => {
    expect(
      write(
        `UPDATE registrations AS r SET push_token = ? WHERE EXISTS (SELECT 1 FROM passes p WHERE p.id = r.pass_id AND ${tied}) AND {grant}`,
      ),
    ).toBeNull();
  });

  it('refuses an EXISTS that is negated, uncorrelated, untied or optional', () => {
    const upd = 'UPDATE registrations AS r SET push_token = ? WHERE';
    for (const sql of [
      `${upd} NOT EXISTS (SELECT 1 FROM passes p WHERE p.id = r.pass_id AND ${tied}) AND {grant}`,
      `${upd} EXISTS (SELECT 1 FROM passes p WHERE p.id = ? AND ${tied}) AND r.pass_id = ? AND {grant}`,
      `${upd} EXISTS (SELECT 1 FROM passes p WHERE p.id = r.pass_id AND p.mode = {mode}) AND {grant}`,
      `${upd} EXISTS (SELECT 1 FROM passes p WHERE p.id = r.pass_id OR ${tied}) AND {grant}`,
      `${upd} (r.id = ? OR EXISTS (SELECT 1 FROM passes p WHERE p.id = r.pass_id AND ${tied})) AND {grant}`,
      `${upd} EXISTS (SELECT 1 FROM passes p JOIN registrations r ON r.pass_id = p.id WHERE p.id = r.pass_id AND ${tied}) AND {grant}`,
      `${upd} EXISTS (SELECT 1 FROM passes p WHERE p.id = r.pass_id AND ${tied} UNION SELECT 1) AND {grant}`,
      `${upd} r.pass_id IN (SELECT p.id FROM passes p WHERE ${tied} UNION SELECT ?) AND {grant}`,
    ])
      expect(write(sql), sql).toBe(OVERRIDE);
  });
});

describe('an upsert update carries the guard of an UPDATE', () => {
  const insert =
    'INSERT INTO broadcasts (id, org_id, mode, state) SELECT ?, {org}, {mode}, ? WHERE {grant}';
  it('refuses DO UPDATE with no tenant guard', () => {
    expect(write(`${insert} ON CONFLICT(id) DO UPDATE SET state = excluded.state`)).toBe(OVERRIDE);
    expect(
      write(`${insert} ON CONFLICT(id) DO UPDATE SET state = excluded.state WHERE org_id = {org}`),
    ).toBe(OVERRIDE);
  });

  it('accepts DO UPDATE tied to the org and mode of the target', () => {
    expect(
      write(
        `${insert} ON CONFLICT(id) DO UPDATE SET state = excluded.state WHERE broadcasts.org_id = {org} AND broadcasts.mode = {mode}`,
      ),
    ).toBeNull();
  });
});

describe('every table is classified', () => {
  it('refuses an org-less child reached with no tied parent', () => {
    expect(write('DELETE FROM connection_inbox WHERE {grant} AND connection_id = ?', 'org')).toBe(
      OVERRIDE,
    );
    expect(
      write('UPDATE template_versions SET manifest = ? WHERE {grant} AND template_id = ?', 'org'),
    ).toBe(OVERRIDE);
  });

  it('refuses platform authority tables and unlisted ones', () => {
    expect(
      write(
        "INSERT INTO platform_role_grants (user_id, role) SELECT ?, 'admin' WHERE {grant}",
        'org',
      ),
    ).toBe('GRANT_UNGUARDED_TABLE');
    expect(write('INSERT INTO widgets (x) SELECT ? WHERE {grant}', 'org')).toBe(OVERRIDE);
    expect(read('SELECT 1 FROM user_emails e WHERE {org} IS NOT NULL', 'org')).toBe(OVERRIDE);
  });

  it('accepts the real child writes, tied through their parent', () => {
    expect(
      write(
        `DELETE FROM connection_inbox WHERE connection_id IN
           (SELECT c.id FROM connections c WHERE c.id = ? AND c.org_id = {org}) AND event_id = ? AND {grant}`,
        'org',
      ),
    ).toBeNull();
    expect(
      write(
        `INSERT INTO webhook_events (connection_id, event_id, received_at)
         SELECT c.id, ?, ? FROM connections c WHERE c.id = ? AND c.org_id = {org} AND {grant}`,
        'org',
      ),
    ).toBeNull();
  });
});

describe('a read cannot skip its tie', () => {
  it('refuses a schema-qualified table, a reused alias, and untied tables', () => {
    expect(read('SELECT p.id FROM main.passes p WHERE {org} IS NOT NULL')).toBe(OVERRIDE);
    expect(
      read(
        'SELECT x.id FROM passes x WHERE EXISTS (SELECT 1 FROM passes x WHERE x.org_id = {org} AND x.mode = {mode})',
      ),
    ).toBe(OVERRIDE);
    expect(read('SELECT u.email FROM users u WHERE {org} IS NOT NULL')).toBe(OVERRIDE);
    expect(
      read(
        'SELECT r.id FROM registrations r JOIN passes p ON p.id = ? WHERE p.org_id = {org} AND p.mode = {mode}',
      ),
    ).toBe(OVERRIDE);
  });

  it('accepts reads tied at their own level', () => {
    expect(read('SELECT p.id FROM passes p WHERE p.org_id = {org} AND p.mode = {mode}')).toBeNull();
    expect(
      read(
        'SELECT r.id FROM registrations r JOIN passes p ON p.id = r.pass_id WHERE p.org_id = {org} AND p.mode = {mode}',
      ),
    ).toBeNull();
  });
});

describe('a write ties what it reads', () => {
  it('refuses an untied source, a RETURNING subquery and a WITH body', () => {
    expect(
      write(
        'INSERT INTO broadcasts (id, org_id, mode, state) SELECT ?, {org}, {mode}, b.state FROM broadcasts b WHERE {grant}',
      ),
    ).toBe(OVERRIDE);
    expect(
      write(
        'UPDATE broadcasts SET state = ? WHERE org_id = {org} AND mode = {mode} AND {grant} RETURNING (SELECT group_concat(id) FROM passes)',
      ),
    ).toBe(OVERRIDE);
    expect(
      write(
        'WITH src AS (SELECT id FROM broadcasts) UPDATE broadcasts SET state = ? WHERE org_id = {org} AND mode = {mode} AND id IN (SELECT id FROM src) AND {grant}',
      ),
    ).toBe(OVERRIDE);
  });

  it('reads a platform-or-own credential only through a tied enrolment source', () => {
    const insert = (pin: string) =>
      write(
        `INSERT INTO wallet_provider_instance_operations (id, instance_id, credential_version_id)
         SELECT ?, i.id, ${pin} FROM wallet_provider_instances i
         WHERE i.id = ? AND i.org_id = {org} AND i.mode = {mode} AND {grant}`,
      );
    expect(insert(sourcePinSql('i.account_id', true))).toBeNull();
    expect(insert(sourcePinSql('i.account_id'))).toBe(OVERRIDE);
    const via = (column: string, tie: string) =>
      `(SELECT sc.current_version_id FROM wallet_provider_accounts sa JOIN wallet_credentials sc
        ON sc.id = sa.${column} WHERE sa.id = i.account_id${tie})`;
    expect(insert(via('credential_id', ' AND sa.org_id = {org} AND sa.mode = {mode}'))).toBe(
      OVERRIDE,
    );
    expect(insert(via('credential_source_id', ' AND sa.mode = {mode}'))).toBe(OVERRIDE);
  });

  it('accepts a source tied to the tenant', () => {
    expect(
      write(
        'INSERT INTO broadcasts (id, org_id, mode, state) SELECT ?, {org}, {mode}, b.state FROM broadcasts b WHERE b.id = ? AND b.org_id = {org} AND b.mode = {mode} AND {grant}',
      ),
    ).toBeNull();
    expect(
      write(
        `INSERT INTO connection_webhook_replays
          (id, retention_id, connection_id, org_id, actor_type, actor_id, replay_generation, created_at)
         SELECT ?, r.id, r.connection_id, {org}, ?, ?, r.replay_generation, ?
         FROM connection_webhook_retention r
         WHERE r.id = ? AND r.org_id = {org} AND r.last_replay_id = ? AND {grant}`,
        'org',
      ),
    ).toBeNull();
  });
});

describe('real template and transfer statements', () => {
  const v = {
    templateId: 't1',
    version: '1.0.0',
    buildKey: 'k',
    manifest: {},
    passJson: {},
    assets: [],
    report: {},
    createdBy: null,
    createdAt: 1,
  } as never;
  it('a tenant writes versions and hashes only of its own template', () => {
    const [insert] = versionStatementSql(v, true);
    expect(lint(writePart(`${insert.sql} AND {grant}`, insert.params), 'org')).toBeNull();
    const [bare] = versionStatementSql(v);
    expect(lint(writePart(`${bare.sql} AND {grant}`, bare.params), 'org')).toBe(OVERRIDE);
    const h = versionHashesSql('t1', '1.0.0', { contentHash: 'h', assetHashes: [] }, 1, 'c1', true);
    expect(lint(writePart(`${h.sql} AND {grant}`, h.params), 'org')).toBeNull();
    const open = versionHashesSql('t1', '1.0.0', { contentHash: 'h', assetHashes: [] }, 1, 'c1');
    expect(lint(writePart(`${open.sql} AND {grant}`, open.params), 'org')).toBe(OVERRIDE);
    expect(lint(writePart(`${open.sql} AND {grant}`, open.params), 'platform')).toBeNull();
  });

  it('the transfer payload insert is tied for tenant and holder grants', () => {
    const env = { kekVersion: 1, iv: 'iv', wrappedDek: 'd', ciphertext: 'c' };
    const tenant = payloadPart({ principal: { kind: 'user' } } as never, 'p1', 'insert', 'x1', env);
    expect(lint(tenant)).toBeNull();
    const holder = payloadPart(
      { principal: { kind: 'holder' } } as never,
      'p1',
      'insert',
      'x1',
      env,
    );
    expect(lint(holder, 'org_mode', true)).toBeNull();
  });
});

describe('a platform singleton a tenant part may insert', () => {
  it('accepts the keyset initialization the scan claim carries, and nothing else on it', () => {
    let sql = '';
    const prepare = (s: string) => {
      sql = s;
      return { bind: () => ({}) };
    };
    credentialRefKeysetInitializeStmt({ prepare } as never, 'a'.repeat(64), {
      sql: '{grant}',
      params: [],
    });
    expect(lint(writePart(splitRaceTag(sql).body, params(sql)))).toBeNull();
    expect(write('UPDATE credential_ref_keyset SET commitment = ? WHERE id = 1 AND {grant}')).toBe(
      'GRANT_UNGUARDED_TABLE',
    );
    expect(write('INSERT INTO nfc_tag_systems (id) SELECT ? WHERE {grant}')).toBe(
      'GRANT_UNGUARDED_TABLE',
    );
  });

  it('refuses an insert compound that can add rows', () => {
    const src = `INSERT INTO broadcasts (id, org_id, mode) SELECT ?, {org}, {mode} WHERE {grant}`;
    expect(write(src)).toBeNull();
    expect(write(`${src} UNION SELECT ?, ?, ?`)).toBe(OVERRIDE);
    expect(write(`${src} EXCEPT SELECT ?, ?, ? WHERE {grant}`)).toBe(OVERRIDE);
  });
});
