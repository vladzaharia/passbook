import { beforeAll, describe, expect, it, vi } from 'vitest';
import { fakeAuth, fixtures, makeEnv, makeOrg, makeUser } from '../../../../test/helpers/index.ts';
import { createApp } from '../../app.ts';
import { ManualClock } from '../../platform/clock.ts';
import { first, run } from '../../platform/db.ts';
import type { AppEnv } from '../../platform/env.ts';
import { createServiceContext } from '../../platform/service-context.ts';
import { mintOrgScimToken } from './token-service.ts';

const fake = fakeAuth();
const clock = new ManualClock();
let env: AppEnv;
const app = createApp({ stores: fake.stores, clock });
const actor = { type: 'user', id: 'admin-1' } as const;
const ORIGIN = 'https://wallet.test';

beforeAll(async () => {
  env = await makeEnv();
  fake.bindSessions(env.DB, clock);
});

async function team(preset = 'legacy') {
  const f = fixtures(env, clock);
  const org = await makeOrg(f, { preset });
  const { token, baseUrl } = await mintOrgScimToken(
    createServiceContext(env, { clock }),
    actor,
    org.id,
    ORIGIN,
  );
  return { f, org, token, baseUrl };
}

const scim = (
  t: { baseUrl: string; token: string },
  method: string,
  path: string,
  body?: unknown,
) =>
  app.request(
    `${t.baseUrl}${path}`,
    {
      method,
      headers: {
        authorization: `Bearer ${t.token}`,
        ...(body === undefined ? {} : { 'content-type': 'application/scim+json' }),
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    },
    env,
  );

const userBody = (email: string, extra: object = {}) => ({
  schemas: ['urn:ietf:params:scim:schemas:core:2.0:User'],
  userName: email,
  active: true,
  ...extra,
});

describe('org SCIM filters', () => {
  const find = (t: Awaited<ReturnType<typeof team>>, filter: string) =>
    scim(t, 'GET', `/Users?filter=${encodeURIComponent(filter)}`);

  it('refuses unknown and prototype attribute names with a 400', async () => {
    const t = await team();
    for (const attr of ['constructor', '__proto__', 'toString', 'nope', 'hasOwnProperty'])
      expect((await find(t, `${attr} eq "x"`)).status, attr).toBe(400);
  });

  it('reads attribute names in any case and normalises the email value', async () => {
    const t = await team();
    await scim(t, 'POST', '/Users', userBody('case@example.test'));
    for (const f of ['USERNAME eq "Case@Example.TEST"', 'userName EQ "case@example.test"']) {
      const body = (await (await find(t, f)).json()) as { totalResults: number };
      expect(body.totalResults, f).toBe(1);
    }
  });
});

describe('org SCIM token routes', () => {
  const path = (orgId: string) => `/api/v1/orgs/${orgId}/scim-token`;
  const call = (orgId: string, headers: Record<string, string>, method = 'POST') =>
    app.request(`${ORIGIN}${path(orgId)}`, { method, headers }, env);

  it('refuses an API key even with org:write', async () => {
    const t = await team();
    const headers = fake.apiKey({ orgId: t.org.id, scopes: ['org:write', 'org:read'] });
    expect((await call(t.org.id, headers)).status).toBe(403);
    expect((await call(t.org.id, headers, 'DELETE')).status).toBe(403);
  });

  async function orgAdmin(
    t: Awaited<ReturnType<typeof team>>,
    authTime: number,
    existing?: Awaited<ReturnType<typeof makeUser>>,
  ) {
    const user = existing ?? (await makeUser(t.f));
    const invitation = t.f.ids.id();
    const now = clock.now();
    await run(
      env.DB,
      'INSERT INTO org_invitations (id, org_id, email, roles, token_hash, created_at, expires_at, accepted_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
      [
        invitation,
        t.org.id,
        user.primaryEmail,
        '["org_admin"]',
        t.f.ids.token(),
        now,
        now + 1e6,
        now,
      ],
    );
    await run(
      env.DB,
      'INSERT INTO org_memberships (id, org_id, user_id, invitation_id, roles, created_at) VALUES (?, ?, ?, ?, ?, ?)',
      [t.f.ids.id(), t.org.id, user.id, invitation, '["org_admin"]', now],
    );
    return fake.session({ userId: user.id, roles: ['user'], authTime });
  }

  it('asks for a recent sign-in from a session', async () => {
    const t = await team();
    const old = await orgAdmin(t, clock.now() - 3_600_000);
    const res = await call(t.org.id, old);
    expect(res.status, await res.clone().text()).toBe(403);
    expect(((await res.json()) as { code: string }).code).toBe('STEP_UP_REQUIRED');
  });

  it('mints for a signed-in admin and records the token id', async () => {
    const t = await team();
    const admin = await orgAdmin(t, clock.now());
    const res = await call(t.org.id, admin);
    expect(res.status, await res.clone().text()).toBe(201);
    expect(res.headers.get('cache-control')).toBe('no-store');
    const row = await first<{ detail: string }>(
      env.DB,
      "SELECT detail FROM audit_log WHERE org_id = ? AND action = 'org_scim_token.mint' ORDER BY id DESC",
      [t.org.id],
    );
    expect(row?.detail).toContain('tokenId');
    expect((await call(t.org.id, admin, 'DELETE')).status).toBe(200);
    const rev = await first<{ detail: string }>(
      env.DB,
      "SELECT detail FROM audit_log WHERE org_id = ? AND action = 'org_scim_token.revoke'",
      [t.org.id],
    );
    expect(rev?.detail).toContain('tokenId');
  });

  it('mails the org admins on mint and revoke, never with the token', async () => {
    const send = vi.fn().mockResolvedValue({ messageId: 'm1' });
    (env as unknown as { EMAIL: unknown }).EMAIL = { send };
    const t = await team();
    const admin = await orgAdmin(t, clock.now());
    send.mockClear();
    const res = await call(t.org.id, admin);
    const { token } = (await res.json()) as { token: string };
    await vi.waitFor(() => expect(send).toHaveBeenCalledTimes(1));
    expect(JSON.stringify(send.mock.calls[0])).not.toContain(token);
    expect((await call(t.org.id, admin, 'DELETE')).status).toBe(200);
    await vi.waitFor(() => expect(send).toHaveBeenCalledTimes(2));
  });

  it('refuses a personal org with SCIM_PERSONAL_ORG', async () => {
    const t = await team();
    const owner = await makeUser(t.f);
    const personal = await makeOrg(t.f, { personalUserId: owner.id });
    const session = await orgAdmin({ ...t, org: personal }, clock.now(), owner);
    const res = await call(personal.id, session);
    expect(res.status, await res.clone().text()).toBe(403);
    expect(((await res.json()) as { code: string }).code).toBe('SCIM_PERSONAL_ORG');
  });

  it('answers a caller without authority the same for personal and other orgs', async () => {
    const t = await team();
    const owner = await makeUser(t.f);
    const personal = await makeOrg(t.f, { personalUserId: owner.id });
    const stranger = await makeUser(t.f);
    const session = fake.session({ userId: stranger.id, roles: ['user'], authTime: clock.now() });
    const res = await call(personal.id, session);
    expect(res.status).toBe(403);
    expect(((await res.json()) as { code: string }).code).not.toBe('SCIM_PERSONAL_ORG');
  });
});
