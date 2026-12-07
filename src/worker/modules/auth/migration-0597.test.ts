// Migration 0597: the scoped session row and the key's scope column, checked in the schema itself.
import { describe, expect, it } from 'vitest';
import {
  fixtures,
  makeApiKey,
  makeOrg,
  makeSession,
  makeUser,
} from '../../../../test/helpers/index.ts';
import { all, first, run } from '../../platform/db.ts';
import { harness } from './test-support.ts';

const MIGRATION = 597;

describe(`migration ${MIGRATION} (org sign-on session row)`, () => {
  async function setup() {
    const h = await harness();
    const f = fixtures(h.env, h.clock);
    const org = await makeOrg(f);
    const user = await makeUser(f);
    return { h, f, org, user };
  }
  const insert = (
    db: D1Database,
    userId: string,
    amr: string,
    roles: string,
    scope: string | null,
    id = crypto.randomUUID(),
  ) =>
    run(
      db,
      `INSERT INTO sessions (id_hash, user_id, amr, roles, csrf_secret, created_at, last_seen_at, idle_expires_at, expires_at, scope_org_id)
       VALUES (?, ?, ?, ?, 'c', 1, 1, 2, 3, ?)`,
      [id, userId, amr, roles, scope],
    );

  it('keeps the triggers and indexes of the rebuilt table', async () => {
    const { h } = await setup();
    const names = (
      await all<{ name: string }>(
        h.env.DB,
        `SELECT name FROM sqlite_master WHERE tbl_name IN ('sessions', 'api_keys')`,
      )
    ).map((r) => r.name);
    for (const n of [
      'sessions_csrf_secret_immutable',
      'sessions_retire_id',
      'sessions_no_replace',
      'sessions_authority_immutable',
      'sessions_user',
      'sessions_expiry',
      'org_sso_sessions_by_org',
      'api_keys_scope_org_insert',
      'api_keys_scope_org_immutable',
    ])
      expect(names).toContain(n);
    h.restore();
  });

  it('accepts a scoped org_sso session and refuses a malformed one', async () => {
    const { h, org, user } = await setup();
    const db = h.env.DB;
    await insert(db, user.id, 'org_sso', '["user"]', org.id);
    await expect(insert(db, user.id, 'org_sso', '["user"]', null)).rejects.toThrow();
    await expect(insert(db, user.id, 'org_sso', '["user","admin"]', org.id)).rejects.toThrow();
    await expect(insert(db, user.id, 'org_sso', '["console"]', org.id)).rejects.toThrow();
    await expect(insert(db, user.id, 'oidc', '["user"]', org.id)).rejects.toThrow();
    h.restore();
  });

  it('refuses to change a session scope', async () => {
    const { h, f, org, user } = await setup();
    const other = await makeOrg(f);
    const s = await makeSession(f, { userId: user.id, amr: 'org_sso', scopeOrg: org.id });
    const hash = await first<{ id_hash: string }>(
      h.env.DB,
      `SELECT id_hash FROM sessions WHERE amr = 'org_sso' AND scope_org_id = ?`,
      [org.id],
    );
    expect(s.userId).toBe(user.id);
    await expect(
      run(h.env.DB, 'UPDATE sessions SET scope_org_id = ? WHERE id_hash = ?', [
        other.id,
        hash?.id_hash ?? '',
      ]),
    ).rejects.toThrow();
    h.restore();
  });

  it('pins an api key scope to its own org, and refuses to change it', async () => {
    const { h, f, org } = await setup();
    const db = h.env.DB;
    const cols = await all<{ name: string }>(db, 'PRAGMA table_info(api_keys)');
    expect(cols.map((c) => c.name)).toContain('created_scope_org');
    const key = await makeApiKey(f, { orgId: org.id });
    await expect(
      run(db, 'UPDATE api_keys SET created_scope_org = ? WHERE id = ?', [org.id, key.id]),
    ).rejects.toThrow();
    const other = await makeOrg(f);
    await expect(
      run(db, 'UPDATE api_keys SET created_scope_org = ? WHERE id = ?', [other.id, key.id]),
    ).rejects.toThrow();
    h.restore();
  });
});
