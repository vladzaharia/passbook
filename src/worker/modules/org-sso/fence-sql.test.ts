import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { makeSession, makeUser } from '../../../../test/helpers/index.ts';
import { all, first, run } from '../../platform/db.ts';
import { consoleSessionSql, strongForOrgSql } from '../../platform/repo-session-strength-sql.ts';
import { f, h, member, org, platformSession, setup, teardown } from '../api-keys/test-kit.ts';

beforeEach(setup);
afterEach(teardown);

async function configIn(state: string) {
  await run(
    h.env.DB,
    `INSERT INTO org_sso_configs (id, org_id, issuer, client_id, kek_version, iv, wrapped_dek, ciphertext, state, created_by, created_at, updated_at)
     VALUES ('cfg', ?, 'https://i', 'c', 1, x'00', x'00', x'00', ?, 'u', 1, 1)`,
    [org.id, state],
  );
}

/** Which of the sessions the helper counts as strong in the org. */
async function strongIds(sql: (alias: string) => string): Promise<string[]> {
  const rows = await all<{ user_id: string }>(
    h.env.DB,
    `SELECT s.user_id FROM sessions s WHERE ${sql('s')}`,
    [],
  );
  return rows.map((r) => r.user_id);
}

describe('enforce fence in the session SQL helpers', () => {
  it('counts every strong kind before enforcement and only the allowed kinds after', async () => {
    const plain = await member('org_admin');
    const exempt = await member('org_admin');
    const ssoUser = await makeUser(f());
    await makeSession(f(), { userId: ssoUser.id, amr: 'org_sso', scopeOrg: org.id });
    const pa = await member('org_admin', { platformAdmin: true });
    await run(
      h.env.DB,
      'INSERT INTO org_sso_exemptions (org_id, user_id, created_by, created_at) VALUES (?, ?, ?, 1)',
      [org.id, exempt.user.id, exempt.user.id],
    );
    const strong = (a: string) => strongForOrgSql(a, `'${org.id}'`);
    const console_ = (a: string) => consoleSessionSql(a, '1', `'${org.id}'`);
    for (const sql of [strong, console_]) {
      await configIn('enabled');
      expect(await strongIds(sql)).toEqual(
        expect.arrayContaining([plain.user.id, exempt.user.id, ssoUser.id, pa.user.id]),
      );
      await run(h.env.DB, "UPDATE org_sso_configs SET state = 'enforced'");
      const ids = await strongIds(sql);
      expect(ids).toEqual(expect.arrayContaining([exempt.user.id, ssoUser.id, pa.user.id]));
      expect(ids).not.toContain(plain.user.id);
      await run(h.env.DB, 'DELETE FROM org_sso_configs');
    }
  });
});

describe('platform suspend', () => {
  const suspend = (headers: Record<string, string>, reason?: string) =>
    h.call(`/api/v1/platform/orgs/${org.id}/sso/suspend`, {
      method: 'POST',
      headers,
      json: reason === undefined ? {} : { reason },
    });

  it('suspends with a reason, ends org sign-on sessions, audits, and refuses an org admin', async () => {
    await configIn('enforced');
    const sso = await makeUser(f());
    await makeSession(f(), { userId: sso.id, amr: 'org_sso', scopeOrg: org.id });
    const plain = await member('org_admin', { platformAdmin: false });
    expect((await suspend(plain.session.headers, 'cause')).status).toBeGreaterThanOrEqual(401);
    const admin = await platformSession();
    expect((await suspend(admin.headers)).status).toBe(422);
    const res = await suspend(admin.headers, 'Suspected takeover');
    expect(res.status, await res.clone().text()).toBe(200);
    const row = await first<{ state: string }>(h.env.DB, 'SELECT state FROM org_sso_configs');
    expect(row?.state).toBe('suspended');
    const revoked = await first<{ revoked_at: number | null }>(
      h.env.DB,
      'SELECT revoked_at FROM sessions WHERE user_id = ?',
      [sso.id],
    );
    expect(revoked?.revoked_at).not.toBeNull();
    const audit = await first<{ detail: string }>(
      h.env.DB,
      "SELECT detail FROM audit_log WHERE action = 'org_sso.platform_suspended'",
    );
    expect(JSON.parse(audit?.detail ?? '{}').reason).toBe('Suspected takeover');
  });
});
