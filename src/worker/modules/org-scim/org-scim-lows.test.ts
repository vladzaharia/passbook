import { beforeAll, describe, expect, it, vi } from 'vitest';
import { fakeAuth, fixtures, makeEnv, makeOrg, makeUser } from '../../../../test/helpers/index.ts';
import { createApp } from '../../app.ts';
import { ManualClock } from '../../platform/clock.ts';
import { all, first, run } from '../../platform/db.ts';
import type { AppEnv } from '../../platform/env.ts';
import type { Logger } from '../../platform/log.ts';
import { createServiceContext } from '../../platform/service-context.ts';
import * as repo from './repo.ts';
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
const userBody = (email: string, extra: object = {}) => ({
  schemas: ['urn:ietf:params:scim:schemas:core:2.0:User'],
  userName: email,
  active: true,
  ...extra,
});
const deactivate = {
  schemas: ['urn:ietf:params:scim:api:messages:2.0:PatchOp'],
  Operations: [{ op: 'Replace', path: 'active', value: 'False' }],
};

async function addMember(t: Awaited<ReturnType<typeof team>>, userId: string, roles: string) {
  const id = t.f.ids.id();
  await member(t, userId, roles, id);
  return id;
}

const actions = async (orgId: string, action: string) =>
  all<{ detail: string }>(env.DB, 'SELECT detail FROM audit_log WHERE org_id = ? AND action = ?', [
    orgId,
    action,
  ]);

describe('org SCIM linking and removal', () => {
  it('audits linking a hand-added member, then removes it on deactivate', async () => {
    const t = await team();
    const person = await makeUser(t.f);
    const mid = await addMember(t, person.id, '["read_only"]');
    const res = await scim(t, 'POST', '/Users', userBody(person.primaryEmail));
    expect(res.status).toBe(201);
    const made = (await res.json()) as { id: string };
    const matched = await actions(t.org.id, 'org_scim_link.match');
    expect(matched).toHaveLength(1);
    expect(matched[0]?.detail).toContain('tokenId');
    expect((await scim(t, 'PATCH', `/Users/${made.id}`, deactivate)).status).toBe(200);
    expect(await revokedAt(mid)).not.toBeNull();
    expect(await actions(t.org.id, 'org_membership.revoke')).toHaveLength(1);
  });

  it('keeps a member promoted to org admin after the caller read their roles', async () => {
    const t = await team();
    const person = await makeUser(t.f);
    const mid = await addMember(t, person.id, '["org_admin"]');
    const made = (await (
      await scim(t, 'POST', '/Users', userBody(person.primaryEmail))
    ).json()) as {
      id: string;
    };
    const real = repo.memberByEmail;
    const stale = vi.spyOn(repo, 'memberByEmail').mockImplementation(async (...args) => {
      const row = await real(...args);
      return row ? { ...row, roles: '["read_only"]' } : row;
    });
    const res = await scim(t, 'PATCH', `/Users/${made.id}`, deactivate);
    stale.mockRestore();
    expect(res.status).toBe(409);
    expect(((await res.json()) as { code?: string }).code).toBe('SCIM_PROTECTED_MEMBER');
    expect(await revokedAt(mid)).toBeNull();
  });

  it('revokes every pending invitation of the person on deactivate', async () => {
    const t = await team();
    const email = 'leaver@example.test';
    const made = (await (await scim(t, 'POST', '/Users', userBody(email))).json()) as {
      id: string;
    };
    await run(
      env.DB,
      'INSERT INTO org_invitations (id, org_id, email, roles, token_hash, created_at, expires_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
      [
        t.f.ids.id(),
        t.org.id,
        email,
        '["read_only"]',
        t.f.ids.token(),
        clock.now(),
        clock.now() + 1e6,
      ],
    );
    expect((await scim(t, 'PATCH', `/Users/${made.id}`, deactivate)).status).toBe(200);
    const live = await all(
      env.DB,
      'SELECT 1 FROM org_invitations WHERE org_id = ? AND email = ? AND revoked_at IS NULL',
      [t.org.id, email],
    );
    expect(live).toHaveLength(0);
  });

  it('finds a leaver whose primary address is stored in mixed case', async () => {
    const t = await team();
    const person = await makeUser(t.f);
    const mixed = person.primaryEmail.replace(/^./, (ch) => ch.toUpperCase());
    await run(env.DB, 'UPDATE users SET primary_email = ? WHERE id = ?', [mixed, person.id]);
    await run(env.DB, 'DELETE FROM user_emails WHERE user_id = ?', [person.id]);
    const mid = await addMember(t, person.id, '["read_only"]');
    const made = (await (
      await scim(t, 'POST', '/Users', userBody(person.primaryEmail))
    ).json()) as {
      id: string;
    };
    expect((await scim(t, 'PATCH', `/Users/${made.id}`, deactivate)).status).toBe(200);
    expect(await revokedAt(mid)).not.toBeNull();
  });
});

describe('org SCIM token mail', () => {
  it('returns the token and logs a code when the mail fails', async () => {
    const send = vi.fn().mockRejectedValue(new Error('provider down'));
    (env as unknown as { EMAIL: unknown }).EMAIL = { send };
    const t = await team();
    const log: Logger = {
      info: vi.fn(),
      error: vi.fn(),
      warn: vi.fn(),
      debug: vi.fn(),
      child: () => log,
    };
    const ctx = createServiceContext(env, { clock, log });
    const admin = await makeUser(t.f);
    await addMember(t, admin.id, '["org_admin"]');
    const made = await mintOrgScimToken(ctx, actor, t.org.id, ORIGIN);
    expect(made.token).toMatch(/^scim_/);
    await vi.waitFor(() =>
      expect(log.error).toHaveBeenCalledWith(
        'org_scim.token_mail',
        expect.objectContaining({ code: 'SCIM_TOKEN_MAIL_FAILED' }),
      ),
    );
  });
});
