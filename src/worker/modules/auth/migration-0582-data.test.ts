// Migration 0582 rebuilds `sessions`: rows seeded before it must come through with every column, and the
// recreated CHECKs and triggers must still act. Runs the real migration list on a database of its own.
import { applyD1Migrations } from 'cloudflare:test';
import { env } from 'cloudflare:workers';
import { beforeAll, describe, expect, it } from 'vitest';

type Migration = { name: string; queries: string[] };
const migrations = (env as unknown as { TEST_MIGRATIONS: Migration[] }).TEST_MIGRATIONS;
const db = (env as unknown as Record<string, D1Database>).KEYSET_TEST_DB_28 as D1Database;
const number = (m: Migration) => Number.parseInt(m.name.slice(0, 4), 10);
const MIGRATION = 582;
const sorted = [...migrations].sort((a, b) => number(a) - number(b));
const previous = number(sorted.filter((m) => number(m) < MIGRATION).at(-1) as Migration);

const exec = (sql: string, ...args: unknown[]) =>
  db
    .prepare(sql)
    .bind(...args)
    .run();
const rows = async (sql: string) => (await db.prepare(sql).all<Record<string, unknown>>()).results;
const SESSIONS = 'SELECT * FROM sessions ORDER BY id_hash';
const KEYS = 'SELECT * FROM api_keys ORDER BY id';
const ORG = 'org-1';
const USER = 'user-1';

const session = (
  id: string,
  amr: string,
  client: string,
  extra: Partial<Record<string, unknown>> = {},
) =>
  exec(
    `INSERT INTO sessions (id_hash, user_id, amr, roles, csrf_secret, created_at, last_seen_at, idle_expires_at,
       expires_at, revoked_at, ip_prefix, user_agent, auth_time, client)
     VALUES (?, ?, ?, ?, ?, 10, 20, 30, 40, ?, ?, ?, ?, ?)`,
    id,
    USER,
    amr,
    extra.roles ?? '["user"]',
    `csrf-${id}`,
    extra.revoked ?? null,
    extra.ip ?? null,
    extra.ua ?? null,
    extra.auth ?? null,
    client,
  );

const key = (id: string, over: Partial<Record<string, unknown>> = {}) =>
  exec(
    `INSERT INTO api_keys (id, org_id, name, prefix, key_hash, scopes, mode, created_at, kind, roles, membership_id,
       expires_at, retire_at, ip_allow, rate_tier, restricted, created_by, created_amr, creator_access_revision)
     VALUES (?, ?, ?, ?, ?, '["passes:read"]', 'live', 5, 'service', '[]', NULL, ?, NULL, ?, ?, 1, ?, ?, ?)`,
    id,
    ORG,
    `Key ${id}`,
    `pfx-${id}`,
    `hash-${id}`,
    over.expires ?? 99,
    over.ipAllow ?? null,
    over.tier ?? null,
    USER,
    over.amr ?? null,
    over.rev ?? 3,
  );

let beforeSessions: Record<string, unknown>[];
let beforeKeys: Record<string, unknown>[];
let afterSessions: Record<string, unknown>[];
let afterKeys: Record<string, unknown>[];

beforeAll(async () => {
  await applyD1Migrations(
    db,
    migrations.filter((m) => number(m) <= previous),
  );
  await exec(
    'INSERT INTO users (id, primary_email, created_at) VALUES (?, ?, 1)',
    USER,
    'u1@example.test',
  );
  await exec(
    "INSERT INTO orgs (id, slug, name, kind, created_at, updated_at) VALUES (?, 'org-one', 'Org One', 'standard', 1, 1)",
    ORG,
  );
  await session('s-oidc-web', 'oidc', 'web', { auth: 111, ip: '203.0.113.0/24', ua: 'Agent/1' });
  await session('s-magic-app', 'magic_link', 'app', { revoked: 35, ua: 'Agent/2' });
  await session('s-break', 'breakglass', 'web', { roles: '["admin","user"]', auth: 5 });
  await exec("INSERT INTO retired_session_ids (id_hash) VALUES ('s-retired')");
  await key('k-plain');
  await key('k-limits', { ipAllow: '["198.51.100.0/24"]', tier: 't600', expires: 12345 });
  await key('k-oidc', { amr: 'oidc', rev: 7 });
  beforeSessions = await rows(SESSIONS);
  beforeKeys = await rows(KEYS);
  await applyD1Migrations(
    db,
    migrations.filter((m) => number(m) <= MIGRATION),
  );
  afterSessions = await rows(SESSIONS);
  afterKeys = await rows(KEYS);
});

describe(`migration ${MIGRATION} over rows that existed before it`, () => {
  it('finds the migration that precedes it by file order', () => {
    expect(previous).toBeLessThan(MIGRATION);
    expect(beforeSessions).toHaveLength(3);
  });

  it('keeps every session row and every pre-existing column value', () => {
    expect(afterSessions.map(({ scope_org_id: _scope, ...rest }) => rest)).toEqual(beforeSessions);
  });

  it('gives every surviving session an empty scope', () => {
    expect(afterSessions.map((r) => r.scope_org_id)).toEqual([null, null, null]);
  });

  it('keeps the client, revoked time, sign-in time and request details of each session', () => {
    const byId = Object.fromEntries(afterSessions.map((r) => [r.id_hash, r]));
    expect(byId['s-magic-app']).toMatchObject({ client: 'app', revoked_at: 35, amr: 'magic_link' });
    expect(byId['s-oidc-web']).toMatchObject({ auth_time: 111, ip_prefix: '203.0.113.0/24' });
    expect(byId['s-break']).toMatchObject({ roles: '["admin","user"]', amr: 'breakglass' });
  });

  it('keeps the retired session ids', async () => {
    expect(await rows('SELECT id_hash FROM retired_session_ids')).toEqual([
      { id_hash: 's-retired' },
    ]);
  });

  it('keeps every api key row and every pre-existing column value', () => {
    expect(afterKeys.map(({ created_scope_org: _scope, ...rest }) => rest)).toEqual(beforeKeys);
  });

  it('gives every surviving api key an empty scope org', () => {
    expect(afterKeys.map((r) => r.created_scope_org)).toEqual([null, null, null]);
  });

  it('keeps the creator epoch and sign-in method of each api key', () => {
    const byId = Object.fromEntries(afterKeys.map((r) => [r.id, r]));
    expect(byId['k-oidc']).toMatchObject({ created_amr: 'oidc', creator_access_revision: 7 });
    expect(byId['k-limits']).toMatchObject({ ip_allow: '["198.51.100.0/24"]', rate_tier: 't600' });
  });

  it('keeps the indexes and triggers by name', async () => {
    const names = (
      await rows(`SELECT name FROM sqlite_master WHERE tbl_name IN ('sessions', 'api_keys')`)
    ).map((r) => r.name);
    for (const n of [
      'sessions_user',
      'sessions_expiry',
      'org_sso_sessions_by_org',
      'sessions_retire_id',
    ])
      expect(names).toContain(n);
  });
});

describe(`migration ${MIGRATION} checks on the rebuilt sessions table`, () => {
  const scoped = (id: string, amr: string, roles: string, scope: string | null) =>
    exec(
      `INSERT INTO sessions (id_hash, user_id, amr, roles, csrf_secret, created_at, last_seen_at, idle_expires_at,
         expires_at, scope_org_id) VALUES (?, ?, ?, ?, 'c', 1, 1, 2, 3, ?)`,
      id,
      USER,
      amr,
      roles,
      scope,
    );

  it('accepts an org_sso row with a scope org and the user role alone', async () => {
    await scoped('c-ok', 'org_sso', '["user"]', ORG);
    expect(await rows("SELECT amr FROM sessions WHERE id_hash = 'c-ok'")).toEqual([
      { amr: 'org_sso' },
    ]);
  });

  it('rejects an org_sso row with no scope org', async () => {
    await expect(scoped('c-no-scope', 'org_sso', '["user"]', null)).rejects.toThrow(
      /CHECK constraint failed/,
    );
  });

  it('rejects a scope org on a row that is not org_sso', async () => {
    await expect(scoped('c-oidc-scope', 'oidc', '["user"]', ORG)).rejects.toThrow(
      /CHECK constraint failed/,
    );
  });

  it('rejects an org_sso row with any role beyond user', async () => {
    await expect(scoped('c-admin', 'org_sso', '["admin","user"]', ORG)).rejects.toThrow(
      /CHECK constraint failed/,
    );
  });

  it('rejects an unknown sign-in method', async () => {
    await expect(scoped('c-bad-amr', 'password', '["user"]', null)).rejects.toThrow(
      /CHECK constraint failed/,
    );
  });
});

describe(`migration ${MIGRATION} triggers recreated on sessions`, () => {
  it('sessions_csrf_secret_immutable refuses changing a csrf secret', async () => {
    await expect(
      exec("UPDATE sessions SET csrf_secret = 'x' WHERE id_hash = 's-oidc-web'"),
    ).rejects.toThrow(/session csrf secret is immutable/);
  });

  it('sessions_authority_immutable refuses changing the roles of a session', async () => {
    await expect(
      exec(`UPDATE sessions SET roles = '["admin"]' WHERE id_hash = 's-oidc-web'`),
    ).rejects.toThrow(/session authority is immutable/);
  });

  it('sessions_authority_immutable refuses changing the scope org of a session', async () => {
    await expect(
      exec("UPDATE sessions SET scope_org_id = 'org-1' WHERE id_hash = 's-oidc-web'"),
    ).rejects.toThrow(/session authority is immutable/);
  });

  it('sessions_authority_immutable still lets a session touch last_seen_at', async () => {
    await exec("UPDATE sessions SET last_seen_at = 99 WHERE id_hash = 's-oidc-web'");
    expect(await rows("SELECT last_seen_at FROM sessions WHERE id_hash = 's-oidc-web'")).toEqual([
      { last_seen_at: 99 },
    ]);
  });

  it('sessions_retire_id records the id of a deleted session', async () => {
    await exec("DELETE FROM sessions WHERE id_hash = 's-magic-app'");
    expect(
      await rows("SELECT id_hash FROM retired_session_ids WHERE id_hash = 's-magic-app'"),
    ).toHaveLength(1);
  });

  it('sessions_no_replace refuses reusing a retired session id', async () => {
    await expect(session('s-magic-app', 'oidc', 'web')).rejects.toThrow(/session ID is retired/);
  });

  it('sessions_no_replace refuses a second row under a live id', async () => {
    await expect(session('s-oidc-web', 'oidc', 'web')).rejects.toThrow(/UNIQUE constraint failed/);
  });
});

describe(`migration ${MIGRATION} triggers added on api_keys`, () => {
  const scopeKey = (id: string, scope: string, amr: string | null) =>
    exec(
      `INSERT INTO api_keys (id, org_id, name, prefix, key_hash, scopes, mode, created_at, kind, roles, restricted,
         created_by, created_amr, creator_access_revision, created_scope_org)
       VALUES (?, ?, 'n', ?, ?, '["passes:read"]', 'live', 5, 'service', '[]', 0, ?, ?, 3, ?)`,
      id,
      ORG,
      `p-${id}`,
      `h-${id}`,
      USER,
      amr,
      scope,
    );

  it('api_keys_scope_org_insert accepts a key scoped to its own org with no sign-in method', async () => {
    await scopeKey('k-scoped', ORG, null);
    expect(await rows("SELECT created_scope_org FROM api_keys WHERE id = 'k-scoped'")).toEqual([
      { created_scope_org: ORG },
    ]);
  });

  it('api_keys_scope_org_insert refuses a scope org other than the key org', async () => {
    await exec(
      "INSERT INTO orgs (id, slug, name, kind, created_at, updated_at) VALUES ('org-2', 'org-two', 'Org Two', 'standard', 1, 1)",
    );
    await expect(scopeKey('k-other', 'org-2', null)).rejects.toThrow(
      /api key scope org must be its own org/,
    );
  });

  it('api_keys_scope_org_insert refuses a scoped key that carries a sign-in method', async () => {
    await expect(scopeKey('k-amr', ORG, 'oidc')).rejects.toThrow(
      /api key scope org must be its own org/,
    );
  });

  it('api_keys_scope_org_immutable refuses changing the scope org afterwards', async () => {
    await expect(
      exec("UPDATE api_keys SET created_scope_org = NULL WHERE id = 'k-scoped'"),
    ).rejects.toThrow(/api key created_scope_org is immutable/);
  });
});
