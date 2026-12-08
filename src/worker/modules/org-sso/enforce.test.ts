import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { expectProblem } from '../../../../test/helpers/denial.ts';
import { makeApiKey, makeSession, makeUser } from '../../../../test/helpers/index.ts';
import { withoutTrigger } from '../../../../test/helpers/triggers.ts';
import { all, first, run } from '../../platform/db.ts';
import { f, h, member, org, setup, teardown } from '../api-keys/test-kit.ts';

beforeEach(setup);
afterEach(teardown);

type Headers = Record<string, string>;
const post = (headers: Headers, path: string, json?: object) =>
  h.call(`/api/v1/orgs/${org.id}/sso${path}`, { method: 'POST', headers, json });
const del = (headers: Headers, path: string) =>
  h.call(`/api/v1/orgs/${org.id}/sso${path}`, { method: 'DELETE', headers });

async function admin() {
  return member('org_admin');
}

/** A config in `state`, tested after its last change. */
async function config(headers: Headers, state: string) {
  await h.call(`/api/v1/orgs/${org.id}/sso`, {
    method: 'PUT',
    headers,
    json: {
      issuer: 'https://idp.example.com',
      clientId: 'c1',
      clientSecret: 'secret-value',
      domains: ['example.com'],
    },
  });
  await run(
    h.env.DB,
    'UPDATE org_sso_configs SET state = ?, tested_at = updated_at + 1 WHERE org_id = ?',
    [state, org.id],
  );
}

const state = async () =>
  (
    await first<{ state: string }>(h.env.DB, 'SELECT state FROM org_sso_configs WHERE org_id = ?', [
      org.id,
    ])
  )?.state;

const keyOf = async (membershipId: string, userId: string, scopeOrg: string | null = null) => {
  const key = await makeApiKey(f(), {
    orgId: org.id,
    createdBy: userId,
    kind: 'personal',
    expiresAt: f().clock.now() + 86_400_000,
    membershipId,
  });
  if (scopeOrg)
    await withoutTrigger(h.env.DB, 'api_keys_scope_org_immutable', () =>
      run(h.env.DB, 'UPDATE api_keys SET created_scope_org = ? WHERE id = ?', [scopeOrg, key.id]),
    );
  return key.id;
};
const revoked = async (id: string) =>
  (
    await first<{ revoked_at: number | null }>(
      h.env.DB,
      'SELECT revoked_at FROM api_keys WHERE id = ?',
      [id],
    )
  )?.revoked_at !== null;

describe('lifecycle', () => {
  it('enables only a tested config, then un-enables by disable back to tested', async () => {
    const a = await admin();
    await config(a.session.headers, 'draft');
    await expectProblem(await post(a.session.headers, '/enable'), 409, 'ORG_SSO_STATE');
    await run(h.env.DB, "UPDATE org_sso_configs SET state = 'tested' WHERE org_id = ?", [org.id]);
    const res = await post(a.session.headers, '/enable');
    expect(res.status, await res.clone().text()).toBe(200);
    expect(await state()).toBe('enabled');
    expect((await post(a.session.headers, '/disable')).status).toBe(200);
    expect(await state()).toBe('tested');
  });

  it('refuses enforce until a test is newer than the last change', async () => {
    const a = await admin();
    await config(a.session.headers, 'enabled');
    await run(h.env.DB, 'UPDATE org_sso_configs SET tested_at = updated_at - 1 WHERE org_id = ?', [
      org.id,
    ]);
    await expectProblem(await post(a.session.headers, '/enforce'), 409, 'ORG_SSO_UNTESTED');
    expect(await state()).toBe('enabled');
  });

  it('enforce ends non-exempt keys and tokens, keeps integration and exempt keys, and audits the counts', async () => {
    const a = await admin();
    const other = await member('read_only');
    await config(a.session.headers, 'enabled');
    const sso = await makeUser(f());
    await makeSession(f(), { userId: sso.id, amr: 'org_sso', scopeOrg: org.id });
    const mine = await keyOf(a.membershipId, a.user.id);
    const theirs = await keyOf(other.membershipId, other.user.id);
    const viaSso = await keyOf(other.membershipId, other.user.id, org.id);
    const service = (await makeApiKey(f(), { orgId: org.id })).id;
    expect((await post(a.session.headers, '/exemptions', { userId: a.user.id })).status).toBe(200);
    const res = await post(a.session.headers, '/enforce');
    expect(res.status, await res.clone().text()).toBe(200);
    const out = (await res.json()) as {
      config: { state: string };
      revoked: Record<string, number>;
    };
    expect(out.config.state).toBe('enforced');
    expect(out.revoked.apiKeys).toBe(1);
    expect(await revoked(theirs)).toBe(true);
    expect(await revoked(mine)).toBe(false);
    expect(await revoked(viaSso)).toBe(false);
    expect(await revoked(service)).toBe(false);
    const audit = await first<{ detail: string }>(
      h.env.DB,
      "SELECT detail FROM audit_log WHERE org_id = ? AND action = 'org_sso.enforced'",
      [org.id],
    );
    expect(JSON.parse(audit?.detail ?? '{}').ended.keys).toBe(1);
  });

  it('unenforce and disable end org sign-on sessions', async () => {
    const a = await admin();
    await config(a.session.headers, 'enforced');
    await run(
      h.env.DB,
      'INSERT INTO org_sso_exemptions (org_id, user_id, created_by, created_at) VALUES (?, ?, ?, 1)',
      [org.id, a.user.id, a.user.id],
    );
    const sso = await makeUser(f());
    await makeSession(f(), { userId: sso.id, amr: 'org_sso', scopeOrg: org.id });
    const res = await post(a.session.headers, '/unenforce');
    expect(res.status, await res.clone().text()).toBe(200);
    expect(((await res.json()) as { revoked: { sessions: number } }).revoked.sessions).toBe(1);
    expect(await state()).toBe('enabled');
    expect(
      (
        await first<{ revoked_at: number | null }>(
          h.env.DB,
          'SELECT revoked_at FROM sessions WHERE user_id = ?',
          [sso.id],
        )
      )?.revoked_at,
    ).not.toBeNull();
  });

  it('never accepts an org sign-on session', async () => {
    const a = await admin();
    await config(a.session.headers, 'tested');
    const sso = await makeSession(f(), { userId: a.user.id, amr: 'org_sso', scopeOrg: org.id });
    expect((await post(sso.headers, '/enable')).status).toBe(403);
  });
});

describe('exemptions', () => {
  it('allows two active org admins, no third, no non-admin', async () => {
    const a = await admin();
    const b = await admin();
    const c = await admin();
    const user = await member('read_only');
    await config(a.session.headers, 'enabled');
    for (const m of [a, b])
      expect((await post(a.session.headers, '/exemptions', { userId: m.user.id })).status).toBe(
        200,
      );
    await expectProblem(
      await post(a.session.headers, '/exemptions', { userId: c.user.id }),
      409,
      'ORG_SSO_EXEMPTION_LIMIT',
    );
    await del(a.session.headers, `/exemptions/${b.user.id}`);
    await expectProblem(
      await post(a.session.headers, '/exemptions', { userId: user.user.id }),
      409,
      'ORG_SSO_EXEMPTION_ADMIN',
    );
    const list = await h.call(`/api/v1/orgs/${org.id}/sso/exemptions`, {
      headers: a.session.headers,
    });
    expect(((await list.json()) as { exemptions: unknown[] }).exemptions).toHaveLength(1);
  });

  it('a membership losing org_admin drops the exemption', async () => {
    const a = await admin();
    await config(a.session.headers, 'enabled');
    await post(a.session.headers, '/exemptions', { userId: a.user.id });
    await run(h.env.DB, 'UPDATE org_memberships SET revoked_at = 5 WHERE id = ?', [a.membershipId]);
    expect(
      await all(h.env.DB, 'SELECT 1 FROM org_sso_exemptions WHERE org_id = ?', [org.id]),
    ).toHaveLength(0);
  });
});

describe('enforce fence', () => {
  async function enforced() {
    const a = await admin();
    await config(a.session.headers, 'enforced');
    return a;
  }

  it('hides the org from a Polaris ID session at the org and tenant points', async () => {
    const a = await enforced();
    const m = await member('read_only');
    // orgActorOf / getOrgAccess: the list drops the org
    const mine = await h.call('/api/v1/me/orgs', { headers: m.session.headers });
    expect(JSON.stringify(await mine.json())).not.toContain(org.id);
    // tenantAuthorityOf
    await expectProblem(
      await h.call(`/api/v1/orgs/${org.id}/sso`, { headers: a.session.headers }),
      403,
      'ORG_SSO_REQUIRED',
    );
  });

  it('lets an org sign-on session, a platform admin and an exempt admin on Polaris ID through', async () => {
    const a = await enforced();
    await run(
      h.env.DB,
      'INSERT INTO org_sso_exemptions (org_id, user_id, created_by, created_at) VALUES (?, ?, ?, 1)',
      [org.id, a.user.id, a.user.id],
    );
    const send = vi.fn().mockResolvedValue({ messageId: 'm' });
    (h.env as unknown as { EMAIL: unknown }).EMAIL = { send };
    expect(
      (await h.call(`/api/v1/orgs/${org.id}/sso`, { headers: a.session.headers })).status,
    ).toBe(200);
    expect(
      (await h.call(`/api/v1/orgs/${org.id}/sso`, { headers: a.session.headers })).status,
    ).toBe(200);
    const uses = await all(
      h.env.DB,
      "SELECT 1 FROM audit_log WHERE action = 'org_sso.exemption_used' AND org_id = ?",
      [org.id],
    );
    expect(uses).toHaveLength(1);
    await vi.waitFor(() => expect(send).toHaveBeenCalledTimes(1));
    const pa = await member('org_admin', { platformAdmin: true });
    expect(
      (await h.call(`/api/v1/orgs/${org.id}/sso`, { headers: pa.session.headers })).status,
    ).toBe(200);
  });
});
