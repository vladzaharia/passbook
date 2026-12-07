import { beforeAll, describe, expect, it } from 'vitest';
import {
  fakeAuth,
  fixtures,
  makeApiKey,
  makeEnv,
  makeOrg,
  makeUser,
} from '../../../../test/helpers/index.ts';
import { createApp } from '../../app.ts';
import { ManualClock } from '../../platform/clock.ts';
import { all, first, run } from '../../platform/db.ts';
import type { AppEnv } from '../../platform/env.ts';
import { createServiceContext } from '../../platform/service-context.ts';
import { mintOrgScimToken, revokeOrgScimToken } from './token-service.ts';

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

describe('org SCIM token', () => {
  it('is shown once, stored hashed and sealed, and replaces the old one', async () => {
    const t = await team();
    expect(t.token).toMatch(/^scim_/);
    const rows = await all<Record<string, unknown>>(
      env.DB,
      'SELECT * FROM org_scim_tokens WHERE org_id = ?',
      [t.org.id],
    );
    expect(rows).toHaveLength(1);
    expect(JSON.stringify(Object.values(rows[0] ?? {}))).not.toContain(t.token);
    const next = await mintOrgScimToken(
      createServiceContext(env, { clock }),
      actor,
      t.org.id,
      ORIGIN,
    );
    expect((await scim(t, 'GET', '/Users')).status).toBe(401);
    expect((await scim({ ...t, token: next.token }, 'GET', '/Users')).status).toBe(200);
    expect(await revokeOrgScimToken(createServiceContext(env, { clock }), actor, t.org.id)).toBe(
      true,
    );
    expect((await scim({ ...t, token: next.token }, 'GET', '/Users')).status).toBe(401);
    const audit = await all<{ action: string }>(
      env.DB,
      "SELECT action FROM audit_log WHERE org_id = ? AND action LIKE 'org_scim_token.%' ORDER BY id",
      [t.org.id],
    );
    expect(audit.map((a) => a.action)).toEqual([
      'org_scim_token.mint',
      'org_scim_token.mint',
      'org_scim_token.revoke',
    ]);
  });

  it('is refused for an org without the entitlement', async () => {
    const f = fixtures(env, clock);
    const org = await makeOrg(f, { preset: 'trial' });
    await expect(
      mintOrgScimToken(createServiceContext(env, { clock }), actor, org.id, ORIGIN),
    ).rejects.toMatchObject({ code: 'FEATURE_NOT_INCLUDED' });
  });

  it("does not open another org's endpoint", async () => {
    const a = await team();
    const b = await team();
    const res = await scim({ baseUrl: b.baseUrl, token: a.token }, 'GET', '/Users');
    expect(res.status).toBe(401);
    expect((await app.request(`${a.baseUrl}/Users`, {}, env)).status).toBe(401);
  });
});

describe('org SCIM users', () => {
  it('creates an invited membership, once per userName', async () => {
    const t = await team();
    const res = await scim(
      t,
      'POST',
      '/Users',
      userBody('New.Person@Example.test', { externalId: 'x1' }),
    );
    expect(res.status).toBe(201);
    const made = (await res.json()) as { id: string; userName: string };
    expect(made.userName).toBe('new.person@example.test');
    const invite = await first<{ roles: string; token_hash: string }>(
      env.DB,
      'SELECT roles, token_hash FROM org_invitations WHERE org_id = ? AND email = ?',
      [t.org.id, 'new.person@example.test'],
    );
    expect(JSON.parse(invite?.roles ?? '[]')).toEqual(['viewer']);
    expect(await scim(t, 'POST', '/Users', userBody('new.person@example.test'))).toMatchObject({
      status: 409,
    });
    const found = (await (
      await scim(t, 'GET', '/Users?filter=userName%20eq%20%22new.person%40example.test%22')
    ).json()) as { totalResults: number };
    expect(found.totalResults).toBe(1);
  });

  it('refuses a body that is not a user', async () => {
    const t = await team();
    expect((await scim(t, 'POST', '/Users', { userName: 'not an email' })).status).toBe(400);
  });

  it('removes the membership, pending invitation and CLI tokens on deactivate and on delete', async () => {
    const t = await team();
    const person = await makeUser(t.f);
    const mid = t.f.ids.id();
    await run(
      env.DB,
      'INSERT INTO org_memberships (id, org_id, user_id, invitation_id, roles, created_at) VALUES (?, ?, ?, NULL, ?, ?)',
      [mid, t.org.id, person.id, '["read_only"]', clock.now()],
    );
    const admin = await makeUser(t.f);
    await run(
      env.DB,
      'INSERT INTO org_memberships (id, org_id, user_id, invitation_id, roles, created_at) VALUES (?, ?, ?, NULL, ?, ?)',
      [t.f.ids.id(), t.org.id, admin.id, '["admin"]', clock.now()],
    );
    const key = await makeApiKey(t.f, { orgId: t.org.id });
    await run(
      env.DB,
      "INSERT INTO cli_sessions (id, device_hash, code_mac, client, created_at, expires_at, user_id, org_id, token_id, state) VALUES (?, ?, 'm', '{}', ?, ?, ?, ?, ?, 'approved')",
      [
        t.f.ids.id(),
        t.f.ids.token(16),
        clock.now(),
        clock.now() + 1e9,
        person.id,
        t.org.id,
        key.id,
      ],
    );
    const made = (await (
      await scim(t, 'POST', '/Users', userBody(person.primaryEmail))
    ).json()) as { id: string };
    const off = await scim(t, 'PATCH', `/Users/${made.id}`, {
      schemas: ['urn:ietf:params:scim:api:messages:2.0:PatchOp'],
      Operations: [{ op: 'Replace', path: 'active', value: 'False' }],
    });
    expect(off.status).toBe(200);
    expect(((await off.json()) as { active: boolean }).active).toBe(false);
    expect(
      (
        await first<{ revoked_at: number | null }>(
          env.DB,
          'SELECT revoked_at FROM org_memberships WHERE id = ?',
          [mid],
        )
      )?.revoked_at,
    ).not.toBeNull();
    expect(
      (
        await first<{ token_revoke_reason: string }>(
          env.DB,
          'SELECT token_revoke_reason FROM cli_sessions WHERE token_id = ?',
          [key.id],
        )
      )?.token_revoke_reason,
    ).toBe('membership_ended');
    expect((await scim(t, 'DELETE', `/Users/${made.id}`)).status).toBe(204);
    expect((await scim(t, 'GET', `/Users/${made.id}`)).status).toBe(404);
  });

  it('keeps the last org admin', async () => {
    const t = await team();
    const boss = await makeUser(t.f);
    await run(
      env.DB,
      'INSERT INTO org_memberships (id, org_id, user_id, invitation_id, roles, created_at) VALUES (?, ?, ?, NULL, ?, ?)',
      [t.f.ids.id(), t.org.id, boss.id, '["admin"]', clock.now()],
    );
    const made = (await (await scim(t, 'POST', '/Users', userBody(boss.primaryEmail))).json()) as {
      id: string;
    };
    const res = await scim(t, 'DELETE', `/Users/${made.id}`);
    expect(res.status).toBe(409);
    expect(((await res.json()) as { code?: string }).code).toBe('LAST_ORG_ADMIN');
  });
});

describe('org SCIM groups', () => {
  it('carries members and nothing else', async () => {
    const t = await team();
    const res = await scim(t, 'POST', '/Groups', {
      schemas: ['urn:ietf:params:scim:schemas:core:2.0:Group'],
      displayName: 'Door staff',
      members: [{ value: 'a' }],
    });
    expect(res.status).toBe(201);
    const g = (await res.json()) as { id: string };
    const patched = await scim(t, 'PATCH', `/Groups/${g.id}`, {
      schemas: ['urn:ietf:params:scim:api:messages:2.0:PatchOp'],
      Operations: [
        { op: 'add', path: 'members', value: [{ value: 'b' }] },
        { op: 'remove', path: 'members[value eq "a"]' },
      ],
    });
    expect(((await patched.json()) as { members: { value: string }[] }).members).toEqual([
      { value: 'b' },
    ]);
    expect((await scim(t, 'DELETE', `/Groups/${g.id}`)).status).toBe(204);
  });
});
