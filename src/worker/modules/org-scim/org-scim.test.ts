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

async function invitation(
  t: { f: ReturnType<typeof fixtures>; org: { id: string } },
  userId: string,
  roles: string,
) {
  const user = await first<{ primary_email: string }>(
    env.DB,
    'SELECT primary_email FROM users WHERE id = ?',
    [userId],
  );
  const id = t.f.ids.id();
  await run(
    env.DB,
    'INSERT INTO org_invitations (id, org_id, email, roles, token_hash, created_at, expires_at, accepted_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
    [
      id,
      t.org.id,
      user?.primary_email ?? '',
      roles,
      t.f.ids.token(),
      clock.now(),
      clock.now() + 1e6,
      clock.now(),
    ],
  );
  return id;
}

async function member(
  t: { f: ReturnType<typeof fixtures>; org: { id: string } },
  userId: string,
  roles: string,
  id: string,
) {
  await run(
    env.DB,
    'INSERT INTO org_memberships (id, org_id, user_id, invitation_id, roles, created_at) VALUES (?, ?, ?, ?, ?, ?)',
    [id, t.org.id, userId, await invitation(t, userId, roles), roles, clock.now()],
  );
}
const revokedAt = async (id: string) =>
  (
    await first<{ revoked_at: number | null }>(
      env.DB,
      'SELECT revoked_at FROM org_memberships WHERE id = ?',
      [id],
    )
  )?.revoked_at ?? null;
const deactivate = {
  schemas: ['urn:ietf:params:scim:api:messages:2.0:PatchOp'],
  Operations: [{ op: 'Replace', path: 'active', value: 'False' }],
};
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
    expect(JSON.parse(invite?.roles ?? '[]')).toEqual(['read_only']);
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
      'INSERT INTO org_memberships (id, org_id, user_id, invitation_id, roles, created_at) VALUES (?, ?, ?, ?, ?, ?)',
      [
        mid,
        t.org.id,
        person.id,
        await invitation(t, person.id, '["read_only"]'),
        '["read_only"]',
        clock.now(),
      ],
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

  it('refuses to remove an org admin and audits the refusal', async () => {
    const t = await team();
    const boss = await makeUser(t.f);
    const mid = t.f.ids.id();
    await member(t, boss.id, '["org_admin"]', mid);
    const made = (await (await scim(t, 'POST', '/Users', userBody(boss.primaryEmail))).json()) as {
      id: string;
    };
    const res = await scim(t, 'DELETE', `/Users/${made.id}`);
    expect(res.status).toBe(409);
    expect(((await res.json()) as { code?: string }).code).toBe('SCIM_PROTECTED_MEMBER');
    expect(await revokedAt(mid)).toBeNull();
    const off = await scim(t, 'PATCH', `/Users/${made.id}`, deactivate);
    expect(off.status).toBe(409);
    expect(await revokedAt(mid)).toBeNull();
    const refused = await all<{ action: string }>(
      env.DB,
      "SELECT action FROM audit_log WHERE org_id = ? AND action = 'org_membership.scim_refused'",
      [t.org.id],
    );
    expect(refused.length).toBeGreaterThanOrEqual(1);
    const row = await first<{ detail: string }>(
      env.DB,
      "SELECT detail FROM audit_log WHERE org_id = ? AND action = 'org_membership.scim_refused'",
      [t.org.id],
    );
    expect(row?.detail).toContain('tokenId');
  });

  it('removes a leaver known by a secondary verified address, even when disabled', async () => {
    const t = await team();
    const person = await makeUser(t.f);
    const secondary = `${t.f.ids
      .token(6)
      .toLowerCase()
      .replace(/[^a-z0-9]/g, 'x')}@second.test`;
    await run(
      env.DB,
      "INSERT INTO user_emails (email, user_id, verified_via, verified_at) VALUES (?, ?, 'admin', ?)",
      [secondary, person.id, clock.now()],
    );
    await run(env.DB, "UPDATE users SET status = 'disabled' WHERE id = ?", [person.id]);
    const mid = t.f.ids.id();
    await member(t, person.id, '["read_only"]', mid);
    const made = (await (await scim(t, 'POST', '/Users', userBody(secondary))).json()) as {
      id: string;
    };
    expect((await scim(t, 'PATCH', `/Users/${made.id}`, deactivate)).status).toBe(200);
    expect(await revokedAt(mid)).not.toBeNull();
  });

  it('answers a concurrent create with one link and one conflict', async () => {
    const t = await team();
    const email = 'race@example.test';
    const results = await Promise.all([
      scim(t, 'POST', '/Users', userBody(email)),
      scim(t, 'POST', '/Users', userBody(email)),
    ]);
    expect(results.map((r) => r.status).sort()).toEqual([201, 409]);
    const links = await all(env.DB, 'SELECT 1 FROM org_scim_links WHERE org_id = ? AND email = ?', [
      t.org.id,
      email,
    ]);
    expect(links).toHaveLength(1);
    const invites = await all<{ created_at: number; expires_at: number }>(
      env.DB,
      'SELECT created_at, expires_at FROM org_invitations WHERE org_id = ? AND email = ?',
      [t.org.id, email],
    );
    expect(invites).toHaveLength(1);
    expect((invites[0]?.expires_at ?? 0) - (invites[0]?.created_at ?? 0)).toBe(7 * 86_400_000);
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
