import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { expectProblem } from '../../../../test/helpers/denial.ts';
import { makeApiKey, makeOrg, makeSession, makeUser } from '../../../../test/helpers/index.ts';
import { all, first, run } from '../../platform/db.ts';
import { create, f, h, member, org, other, setup, teardown } from '../api-keys/test-kit.ts';

beforeEach(setup);
afterEach(teardown);

const put = (headers: Record<string, string>, orgId: string, json: object) =>
  h.call(`/api/v1/orgs/${orgId}/sso`, { method: 'PUT', headers, json });
const get = (headers: Record<string, string>, orgId: string) =>
  h.call(`/api/v1/orgs/${orgId}/sso`, { headers });
const body = (over: object = {}) => ({
  issuer: 'https://idp.example.com',
  clientId: 'client-1',
  clientSecret: 'super-secret-value',
  domains: ['example.com'],
  ...over,
});
const mail = () => {
  const send = vi.fn().mockResolvedValue({ messageId: 'm1' });
  (h.env as unknown as { EMAIL: unknown }).EMAIL = { send };
  return send;
};

async function admin() {
  return (await member('org_admin')).session.headers;
}

describe('org sign-on config', () => {
  it('is 404 until it is set, then returns the records to publish and never the secret', async () => {
    const headers = await admin();
    await expectProblem(await get(headers, org.id), 404, 'ORG_SSO_NOT_CONFIGURED');
    const res = await put(headers, org.id, body());
    expect(res.status, await res.clone().text()).toBe(200);
    const text = await res.text();
    expect(text).not.toContain('super-secret-value');
    const cfg = JSON.parse(text) as {
      state: string;
      secretSet: boolean;
      version: number;
      domains: { domain: string; recordName: string; recordValue: string; state: string }[];
    };
    expect(cfg).toMatchObject({ state: 'draft', secretSet: true, version: 1 });
    expect(cfg.domains[0]).toMatchObject({
      domain: 'example.com',
      recordName: '_passbook-verify.example.com',
      state: 'pending',
    });
    expect(cfg.domains[0]?.recordValue).toMatch(/^passbook-verify=.+/);
    const read = await (await get(headers, org.id)).text();
    expect(read).not.toContain('super-secret-value');
    const stored = await first<{ ciphertext: ArrayBuffer }>(
      h.env.DB,
      'SELECT ciphertext FROM org_sso_configs WHERE org_id = ?',
      [org.id],
    );
    expect(new TextDecoder().decode(new Uint8Array(stored?.ciphertext ?? []))).not.toContain(
      'super-secret-value',
    );
  });

  it('needs the secret on first set, and again when the issuer or client changes', async () => {
    const headers = await admin();
    await expectProblem(
      await put(headers, org.id, body({ clientSecret: undefined })),
      422,
      'ORG_SSO_SECRET_REQUIRED',
    );
    await put(headers, org.id, body());
    for (const over of [{ clientId: 'client-2' }, { issuer: 'https://evil.example.net' }])
      await expectProblem(
        await put(headers, org.id, body({ clientSecret: undefined, ...over })),
        422,
        'ORG_SSO_SECRET_REQUIRED',
      );
    const stored = await first<{ issuer: string; client_id: string }>(
      h.env.DB,
      'SELECT issuer, client_id FROM org_sso_configs WHERE org_id = ?',
      [org.id],
    );
    expect(stored).toEqual({ issuer: 'https://idp.example.com', client_id: 'client-1' });
  });

  it('keeps the secret when only the domains change', async () => {
    const headers = await admin();
    await put(headers, org.id, body());
    const cipher = () =>
      first<{ ciphertext: ArrayBuffer }>(
        h.env.DB,
        'SELECT ciphertext FROM org_sso_configs WHERE org_id = ?',
        [org.id],
      ).then((r) => new Uint8Array(r?.ciphertext ?? []));
    const before = await cipher();
    const res = await put(
      headers,
      org.id,
      body({ clientSecret: undefined, domains: ['example.com', 'example.org'] }),
    );
    expect(res.status, await res.clone().text()).toBe(200);
    expect(await cipher()).toEqual(before);
  });

  it('a change drops the state to draft, ends org sign-on sessions, audits and mails the admins', async () => {
    const send = mail();
    const headers = await admin();
    await put(headers, org.id, body());
    await run(
      h.env.DB,
      "UPDATE org_sso_configs SET state = 'enforced', tested_at = 1 WHERE org_id = ?",
      [org.id],
    );
    const user = await makeUser(f());
    const sso = await makeSession(f(), { userId: user.id, amr: 'org_sso', scopeOrg: org.id });
    send.mockClear();
    const res = await put(headers, org.id, body({ issuer: 'https://idp2.example.com' }));
    expect(res.status).toBe(200);
    const cfg = (await res.json()) as { state: string; version: number; testedAt: number | null };
    expect(cfg).toMatchObject({ state: 'draft', version: 2, testedAt: null });
    const session = await first<{ revoked_at: number | null }>(
      h.env.DB,
      'SELECT revoked_at FROM sessions WHERE user_id = ?',
      [user.id],
    );
    expect(session?.revoked_at).not.toBeNull();
    expect(sso.userId).toBe(user.id);
    const audit = await all<{ detail: string }>(
      h.env.DB,
      "SELECT detail FROM audit_log WHERE org_id = ? AND action = 'org_sso.config_changed'",
      [org.id],
    );
    expect(audit).toHaveLength(2);
    expect(JSON.stringify(audit)).not.toContain('super-secret-value');
    await vi.waitFor(() => expect(send).toHaveBeenCalled());
    expect(JSON.stringify(send.mock.calls)).not.toContain('super-secret-value');
  });

  it('writes nothing for the same values again', async () => {
    const headers = await admin();
    await put(headers, org.id, body());
    const res = await put(headers, org.id, body({ clientSecret: undefined }));
    expect(res.status).toBe(200);
    expect(((await res.json()) as { version: number }).version).toBe(1);
    const n = await first<{ n: number }>(
      h.env.DB,
      "SELECT COUNT(*) AS n FROM audit_log WHERE org_id = ? AND action = 'org_sso.config_changed'",
      [org.id],
    );
    expect(n?.n).toBe(1);
  });

  it('adds and removes domains with the config', async () => {
    const headers = await admin();
    await put(headers, org.id, body({ domains: ['example.com', 'example.org'] }));
    await put(
      headers,
      org.id,
      body({ clientSecret: undefined, domains: ['example.org', 'example.net'] }),
    );
    const rows = await all<{ domain: string }>(
      h.env.DB,
      'SELECT domain FROM org_sso_domains WHERE org_id = ? ORDER BY domain',
      [org.id],
    );
    expect(rows.map((r) => r.domain)).toEqual(['example.net', 'example.org']);
  });

  it('refuses a personal org and a bad issuer or domain', async () => {
    const owner = await makeUser(f());
    const personal = await makeOrg(f(), { personalUserId: owner.id });
    const now = h.clock.now();
    await run(
      h.env.DB,
      `INSERT INTO org_invitations (id, org_id, email, roles, token_hash, created_at, expires_at, accepted_at)
       SELECT 'inv-p', ?, primary_email, '["org_admin"]', 'th-p', ?, ?, ? FROM users WHERE id = ?`,
      [personal.id, now, now + 1e6, now, owner.id],
    );
    await run(
      h.env.DB,
      `INSERT INTO org_memberships (id, org_id, user_id, invitation_id, roles, created_at)
       VALUES ('mem-p', ?, ?, 'inv-p', '["org_admin"]', ?)`,
      [personal.id, owner.id, now],
    );
    const session = await makeSession(f(), { userId: owner.id });
    await expectProblem(
      await put(session.headers, personal.id, body()),
      403,
      'ORG_SSO_PERSONAL_ORG',
    );
    const headers = await admin();
    expect((await put(headers, org.id, body({ issuer: 'http://idp.example.com' }))).status).toBe(
      422,
    );
    expect((await put(headers, org.id, body({ domains: ['not a domain'] }))).status).toBe(422);
  });

  it('asks for a recent sign-in on a write, not on a read', async () => {
    const { user } = await member('org_admin');
    const stale = await makeSession(f(), {
      userId: user.id,
      authTime: h.clock.now() - 3_600_000,
    });
    await expectProblem(await put(stale.headers, org.id, body()), 403, 'STEP_UP_REQUIRED');
    await expectProblem(await get(stale.headers, org.id), 404, 'ORG_SSO_NOT_CONFIGURED');
  });
});

describe('org sign-on: who may call it', () => {
  it('refuses a member without org:manage', async () => {
    const { session } = await member('pass_operator');
    await expectProblem(await put(session.headers, org.id, body()), 403, 'FORBIDDEN');
  });

  it('answers org B as not found for a session of org A', async () => {
    const headers = await admin();
    await put(headers, org.id, body());
    const res = await get(headers, other.id);
    expect([403, 404]).toContain(res.status);
    const sso = await makeSession(f(), {
      userId: (await makeUser(f())).id,
      amr: 'org_sso',
      scopeOrg: org.id,
    });
    await expectProblem(await get(sso.headers, other.id), 403, 'IDP_SIGN_IN_REQUIRED');
  });

  it('never lets an org sign-on session read or change the config of its own org', async () => {
    const { user } = await member('org_admin');
    const sso = await makeSession(f(), { userId: user.id, amr: 'org_sso', scopeOrg: org.id });
    await expectProblem(await put(sso.headers, org.id, body()), 403, 'IDP_SIGN_IN_REQUIRED');
    await expectProblem(await get(sso.headers, org.id), 403, 'IDP_SIGN_IN_REQUIRED');
  });

  it('takes an org:sso key and refuses an org:write key on /sso', async () => {
    const expiresAt = h.clock.now() + 30 * 86_400_000;
    const ok = await makeApiKey(f(), { orgId: org.id, scopes: ['org:sso'], expiresAt });
    const bearer = (k: { secret: string }) => ({ authorization: `Bearer ${k.secret}` });
    const res = await put(bearer(ok), org.id, body());
    expect(res.status, await res.clone().text()).toBe(200);
    const write = await makeApiKey(f(), { orgId: org.id, scopes: ['org:write'], expiresAt });
    expect((await put(bearer(write), org.id, body())).status).toBe(403);
    expect((await get(bearer(write), org.id)).status).toBe(403);
    expect((await get(bearer(ok), other.id)).status).toBe(403);
  });
});

describe('minting an org:sso key', () => {
  const keyBody = (over: object = {}) => ({
    orgId: org.id,
    name: 'Sign-on admin',
    scopes: ['org:sso'],
    expiresAt: h.clock.now() + 30 * 86_400_000,
    ...over,
  });

  it('is minted by an org_admin with a fresh step-up, on a live key of one org', async () => {
    const { session } = await member('org_admin');
    expect((await create(session.headers, keyBody())).status).toBe(201);
    await expectProblem(
      await create({ ...session.headers, 'x-passbook-mode': 'test' }, keyBody({ mode: 'test' })),
      422,
      'API_KEY_CREDENTIAL_LIVE_ORG',
    );
  });

  it('is refused without a recent step-up, for an org sign-on session and for a key', async () => {
    const { user } = await member('org_admin');
    const stale = await makeSession(f(), { userId: user.id, authTime: h.clock.now() - 3_600_000 });
    await expectProblem(await create(stale.headers, keyBody()), 403, 'STEP_UP_REQUIRED');
    const sso = await makeSession(f(), { userId: user.id, amr: 'org_sso', scopeOrg: org.id });
    expect((await create(sso.headers, keyBody())).status).toBe(403);
    const parent = await makeApiKey(f(), { orgId: org.id, scopes: ['api-keys:write', 'org:sso'] });
    const res = await h.call('/api/v1/api-keys', {
      method: 'POST',
      headers: { authorization: `Bearer ${parent.secret}` },
      json: keyBody(),
    });
    await expectProblem(res, 403, 'API_KEY_SCOPE_EXCEEDS_CREATOR');
  });
});
