import { beforeAll, describe, expect, it } from 'vitest';
import { z } from 'zod';
import { expectProblem } from '../../../test/helpers/denial.ts';
import { fakeAuth, fixtures, makeEnv, makeOrg, makeUser } from '../../../test/helpers/index.ts';
import { createApp } from '../app.ts';
import {
  getOrgAccess,
  listMyOrgMemberships,
  requireOrgCapability,
} from '../modules/orgs/access.ts';
import { OrgActor, orgActorOf } from '../modules/orgs/org-actor.ts';
import { tenantAuthorityOf } from '../modules/passes/http.ts';
import { assertOrgAccess } from './auth.ts';
import { assertScopeOrg, orgSsoOf, orgSsoStatusOf, orgSsoUnchecked } from './auth-org-scope.ts';
import type { SessionAuth } from './auth-types.ts';
import { assertWorkbenchOrg } from './auth-workbench.ts';
import { ManualClock } from './clock.ts';
import { run } from './db.ts';
import type { AppEnv } from './env.ts';
import { createRouter, register } from './openapi.ts';
import { createServiceContext, serviceContext } from './service-context.ts';

const fake = fakeAuth();
const clock = new ManualClock();
let env: AppEnv;
let orgA: string;
let orgB: string;
let userId: string;
let app: ReturnType<typeof createApp>;

const Ok = z.object({ ok: z.boolean() });
const OrgBody = z.object({ orgId: z.string() });
const sso = (scopeOrg = orgA) => fake.orgSso({ scopeOrg, userId });

// Routes that stand for the module routes a later package declares: one per way a handler can meet the fence.
const probe = createRouter();
register(
  probe,
  'probe',
  {
    method: 'post',
    path: '/scoped-body',
    summary: 'A scoped route that names its org in the body',
    auth: { human: true, requestMode: true, orgSso: 'scoped' },
    body: OrgBody,
    response: Ok,
  },
  async (c) => {
    const auth = c.var.auth;
    if (auth?.kind !== 'session') throw new Error('session expected');
    await requireOrgCapability(
      serviceContext(c),
      orgActorOf(auth),
      c.req.valid('json').orgId,
      'org:read',
    );
    return c.json({ ok: true });
  },
);
register(
  probe,
  'probe',
  {
    method: 'get',
    path: '/unchecked',
    summary: 'A scoped route whose handler never checks an org',
    auth: { human: true, requestMode: true, orgSso: 'scoped' },
    response: Ok,
  },
  async (c) => c.json({ ok: true }),
);
register(
  probe,
  'probe',
  {
    method: 'get',
    path: '/open',
    summary: 'An open route',
    auth: { human: true, signIn: 'any', orgSso: 'open' },
    response: Ok,
  },
  async (c) => c.json({ ok: true }),
);
register(
  probe,
  'probe',
  {
    method: 'get',
    path: '/undeclared',
    summary: 'A route that says nothing about org sign-on',
    auth: { human: true, requestMode: true },
    response: Ok,
  },
  async (c) => c.json({ ok: true }),
);
register(
  probe,
  'probe',
  {
    method: 'get',
    path: '/capability',
    summary: 'A tenant route with a capability: scoped by itself',
    auth: { scope: 'passes:read', capability: 'passes:read' },
    query: OrgBody,
    response: Ok,
  },
  async (c) => {
    const auth = c.var.auth;
    if (!auth) throw new Error('principal expected');
    await tenantAuthorityOf(serviceContext(c), auth, c.req.valid('query').orgId, 'passes:read');
    return c.json({ ok: true });
  },
);

async function join(orgId: string, user: string, role = 'org_admin') {
  const now = clock.now();
  const invitationId = crypto.randomUUID();
  await run(
    env.DB,
    `INSERT INTO org_invitations (id, org_id, email, roles, token_hash, created_at, expires_at, accepted_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      invitationId,
      orgId,
      `${invitationId}@x.test`,
      JSON.stringify([role]),
      invitationId,
      now,
      now + 3_600_000,
      now,
    ],
  );
  await run(
    env.DB,
    'INSERT INTO org_memberships (id, org_id, user_id, invitation_id, roles, created_at) VALUES (?, ?, ?, ?, ?, ?)',
    [crypto.randomUUID(), orgId, user, invitationId, JSON.stringify([role]), now],
  );
}

beforeAll(async () => {
  env = await makeEnv();
  const f = fixtures(env, clock);
  orgA = (await makeOrg(f)).id;
  orgB = (await makeOrg(f)).id;
  userId = (await makeUser(f)).id;
  await join(orgA, userId);
  await join(orgB, userId);
  fake.bindSessions(env.DB, clock);
  app = createApp({ stores: fake.stores, clock });
  app.route('/api/v1/probe', probe);
}, 30_000);

const call = (method: string, path: string, headers: Record<string, string>, body?: unknown) =>
  app.request(
    path,
    {
      method,
      headers: {
        ...headers,
        ...(body === undefined ? {} : { 'content-type': 'application/json' }),
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    },
    env,
  );

describe('org sign-on: the org checks', () => {
  it('reaches its own org and finds no other', async () => {
    const own = await call('post', '/api/v1/probe/scoped-body', sso(), { orgId: orgA });
    expect(own.status).toBe(200);
    await expectProblem(
      await call('post', '/api/v1/probe/scoped-body', sso(), { orgId: orgB }),
      404,
      'NOT_FOUND',
    );
  });

  it('refuses an org id from the query and the path', async () => {
    expect((await call('get', `/api/v1/probe/capability?orgId=${orgA}`, sso())).status).toBe(200);
    await expectProblem(
      await call('get', `/api/v1/probe/capability?orgId=${orgB}`, sso()),
      404,
      'NOT_FOUND',
    );
    await expectProblem(
      await call('get', `/api/v1/orgs/${orgB}/memberships`, sso()),
      404,
      'NOT_FOUND',
    );
  });

  it('leaves an ordinary session in both orgs', async () => {
    const user = fake.session({ userId, roles: ['user'] });
    expect((await call('post', '/api/v1/probe/scoped-body', user, { orgId: orgA })).status).toBe(
      200,
    );
    expect((await call('post', '/api/v1/probe/scoped-body', user, { orgId: orgB })).status).toBe(
      200,
    );
    expect((await call('get', `/api/v1/probe/capability?orgId=${orgB}`, user)).status).toBe(200);
  });

  it('answers the unit checks at each choke point', async () => {
    const ctx = createServiceContext(env, { clock });
    const check = { done: false };
    const actor = orgActorOf({
      kind: 'session',
      userId,
      sessionId: 's1',
      roles: ['user'],
      csrfSecret: 'c',
      amr: 'magic_link',
      mode: 'live',
      scopeOrg: orgA,
      orgCheck: check,
    });
    expect(await getOrgAccess(ctx, actor, orgA)).not.toBeNull();
    expect(await getOrgAccess(ctx, actor, orgB)).toBeNull();
    expect(check.done).toBe(true);
    await expect(requireOrgCapability(ctx, actor, orgB, 'org:read')).rejects.toMatchObject({
      status: 404,
    });
    expect((await listMyOrgMemberships(ctx, actor)).map((m) => m.orgId)).toEqual([orgA]);
    expect(
      (await listMyOrgMemberships(ctx, OrgActor.unscoped(userId))).map((m) => m.orgId).sort(),
    ).toEqual([orgA, orgB].sort());
    const session = {
      kind: 'session',
      userId,
      roles: ['user'],
      scopeOrg: orgA,
    } as unknown as SessionAuth;
    expect(() => assertScopeOrg(session, orgA)).not.toThrow();
    expect(() => assertScopeOrg(session, orgB)).toThrow();
    expect(() => assertScopeOrg(session, null)).toThrow();
    expect(() => assertWorkbenchOrg(session, orgB)).toThrow();
    expect(() => assertOrgAccess(session, orgB)).toThrow();
    const plain = { ...session, scopeOrg: undefined } as unknown as SessionAuth;
    expect(() => assertScopeOrg(plain, orgB)).not.toThrow();
  });
});

describe('org sign-on: the route declaration', () => {
  it('refuses organization sign-in on explicitly personal routes, including setup', async () => {
    const personal = { human: true, orgSso: false } as const;
    expect(orgSsoStatusOf(personal)).toBe('none');
    expect(orgSsoOf(personal)).toBeUndefined();
    for (const route of [
      '/api/v1/me/profile',
      '/api/v1/me/profile/sharing',
      '/api/v1/me/admission-preselections',
    ])
      await expectProblem(await call('get', route, sso()), 403, 'ORG_SSO_SCOPE');
  });

  it('refuses an undeclared route with ORG_SSO_SCOPE', async () => {
    await expectProblem(await call('get', '/api/v1/probe/undeclared', sso()), 403, 'ORG_SSO_SCOPE');
    expect((await call('get', '/api/v1/probe/undeclared', fake.user(userId))).status).toBe(200);
  });

  it('admits an open route', async () => {
    expect((await call('get', '/api/v1/probe/open', sso())).status).toBe(200);
  });

  it('fails a scoped route that ran no org check', async () => {
    await expectProblem(
      await call('get', '/api/v1/probe/unchecked', sso()),
      500,
      'ORG_SSO_UNCHECKED',
    );
    expect((await call('get', '/api/v1/probe/unchecked', fake.user(userId))).status).toBe(200);
  });

  it('derives scoped from a capability, and never for an admin session', () => {
    expect(orgSsoOf({ scope: 'passes:read', capability: 'passes:read' })).toBe('scoped');
    expect(
      orgSsoOf({ scope: 'passes:read', capability: 'passes:read', session: 'admin' }),
    ).toBeUndefined();
    expect(orgSsoOf({ human: true })).toBeUndefined();
    expect(orgSsoOf({ human: true, orgSso: 'open' })).toBe('open');
    const principal = {
      kind: 'session',
      scopeOrg: orgA,
      orgCheck: { done: false },
    } as unknown as SessionAuth;
    expect(orgSsoUnchecked(principal, 'scoped')).toBe(true);
    expect(orgSsoUnchecked(principal, 'open')).toBe(false);
  });
});

describe('org sign-on: holder, admin, personal and /me writes', () => {
  const refused: [string, string, string, unknown?][] = [
    ['holder read', 'get', '/api/v1/me/passes'],
    ['me write', 'post', '/api/v1/me/emails', { email: 'x@example.test' }],
    ['me delete', 'delete', '/api/v1/me/passes/p1'],
    ['admin list', 'get', '/api/v1/users'],
    ['admin write', 'post', '/api/v1/users/someone/sessions/revoke', {}],
    ['org close', 'post', `/api/v1/orgs/${orgA}/close`, {}],
    ['org reopen', 'post', `/api/v1/orgs/${orgA}/reopen`, {}],
    ['workbench contexts', 'get', '/api/v1/workbench/contexts'],
  ];
  it.each(refused)('refuses %s', async (_name, method, path, body) => {
    await expectProblem(await call(method, path, sso(), body), 403, 'ORG_SSO_SCOPE');
  });
});

describe('org sign-on: routes moved out of router-level guards', () => {
  it('lists its own membership only', async () => {
    const own = await call('get', '/api/v1/orgs/memberships/me', sso());
    expect(own.status).toBe(200);
    const orgs = ((await own.json()) as { items: { orgId: string }[] }).items.map((i) => i.orgId);
    expect(orgs).toEqual([orgA]);
    const all = await call('get', '/api/v1/orgs/memberships/me', fake.user(userId));
    const every = ((await all.json()) as { items: { orgId: string }[] }).items.map((i) => i.orgId);
    expect(every.sort()).toEqual([orgA, orgB].sort());
  });

  it('reads metrics of its own org and finds no other', async () => {
    const q = (orgId: string) => `/api/v1/metrics/overview?orgId=${orgId}&range=7d`;
    expect((await call('get', q(orgA), sso())).status).toBe(200);
    await expectProblem(await call('get', q(orgB), sso()), 404, 'NOT_FOUND');
    const activity = (orgId: string) => `/api/v1/metrics/activity?orgId=${orgId}`;
    expect((await call('get', activity(orgA), sso())).status).toBe(200);
    await expectProblem(await call('get', activity(orgB), sso()), 404, 'NOT_FOUND');
  });
});
