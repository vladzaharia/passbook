import { beforeAll, describe, expect, it } from 'vitest';
import { z } from 'zod';
import { expectProblem } from '../../../test/helpers/denial.ts';
import { fakeAuth, fixtures, makeEnv, makeOrg, makeUser } from '../../../test/helpers/index.ts';
import { createApp } from '../app.ts';
import { tenantAuthorityOf } from '../modules/passes/http.ts';
import { fenceOrgSessions } from './auth-org-scope.ts';
import type { AuthStores, SessionAuth } from './auth-types.ts';
import { admitTokenSession } from './auth-workbench.ts';
import { ManualClock } from './clock.ts';
import { run } from './db.ts';
import type { AppEnv } from './env.ts';
import { createRouter, register } from './openapi.ts';
import { type ServiceContext, serviceContext } from './service-context.ts';

const fake = fakeAuth();
const clock = new ManualClock();
let env: AppEnv;
let orgA: string;
let orgB: string;
let userId: string;
let app: ReturnType<typeof createApp>;
let early: ServiceContext | undefined;

const Ok = z.object({ ok: z.boolean() });
const OrgQuery = z.object({ orgId: z.string() });
const owner = new Map<string, string>();
const sso = (scopeOrg = orgA) => fake.orgSso({ scopeOrg, userId });

const probe = createRouter();
// A non-org `{id}`: the handler finds the owning org of the resource, as a module does.
register(
  probe,
  'probe',
  {
    method: 'get',
    path: '/things/{id}',
    summary: 'A tenant route with a non-org id',
    auth: { scope: 'passes:read', capability: 'passes:read' },
    query: OrgQuery,
    response: Ok,
  },
  async (c) => {
    const auth = c.var.auth;
    const org = owner.get(c.req.param('id') ?? '');
    if (!auth || !org) return c.json({ ok: false }, 404);
    await tenantAuthorityOf(serviceContext(c), auth, org, 'passes:read');
    return c.json({ ok: true });
  },
);
// Acts on an org it never checks: the caller's own `?orgId` must not stand in for the check.
register(
  probe,
  'probe',
  {
    method: 'get',
    path: '/spoof',
    summary: 'A scoped route that acts on an unchecked org',
    auth: { scope: 'passes:read', orgSso: 'scoped' },
    query: OrgQuery,
    response: Ok,
  },
  async (c) => c.json({ ok: true }),
);
probe.use('/early', async (c, next) => {
  early = serviceContext(c);
  await next();
});
register(
  probe,
  'probe',
  {
    method: 'get',
    path: '/early',
    summary: 'A scoped route behind a context built before the session',
    auth: { human: true, requestMode: true, orgSso: 'open' },
    response: Ok,
  },
  async (c) => c.json({ ok: true }),
);

beforeAll(async () => {
  env = await makeEnv();
  const f = fixtures(env, clock);
  orgA = (await makeOrg(f)).id;
  orgB = (await makeOrg(f)).id;
  userId = (await makeUser(f)).id;
  const now = clock.now();
  for (const orgId of [orgA, orgB]) {
    const id = crypto.randomUUID();
    await run(
      env.DB,
      `INSERT INTO org_invitations (id, org_id, email, roles, token_hash, created_at, expires_at, accepted_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      [id, orgId, `${id}@x.test`, '["org_admin"]', id, now, now + 3_600_000, now],
    );
    await run(
      env.DB,
      'INSERT INTO org_memberships (id, org_id, user_id, invitation_id, roles, created_at) VALUES (?, ?, ?, ?, ?, ?)',
      [crypto.randomUUID(), orgId, userId, id, '["org_admin"]', now],
    );
  }
  owner.set('mine', orgA);
  owner.set('theirs', orgB);
  fake.bindSessions(env.DB, clock);
  app = createApp({ stores: fake.stores, clock });
  app.route('/api/v1/probe', probe);
}, 30_000);

const call = (method: string, path: string, headers: Record<string, string>) =>
  app.request(path, { method, headers }, env);

describe('org sign-on: a non-org id in the path', () => {
  it('reaches a resource of its own org', async () => {
    expect((await call('get', `/api/v1/probe/things/mine?orgId=${orgA}`, sso())).status).toBe(200);
  });

  it('finds a resource of another org by the resource lookup', async () => {
    await expectProblem(
      await call('get', `/api/v1/probe/things/theirs?orgId=${orgA}`, sso()),
      404,
      'NOT_FOUND',
    );
    // The same resource is reachable when the org is named truthfully by a session without a fence.
    expect(
      (await call('get', `/api/v1/probe/things/theirs?orgId=${orgB}`, fake.user(userId))).status,
    ).toBe(200);
  });
});

describe('org sign-on: the tripwire', () => {
  it('is not satisfied by the caller naming its own org', async () => {
    await expectProblem(
      await call('get', `/api/v1/probe/spoof?orgId=${orgA}`, sso()),
      500,
      'ORG_SSO_UNCHECKED',
    );
  });

  it('keeps its record per request, on a copy of the principal', async () => {
    const shared = {
      kind: 'session',
      userId,
      roles: ['user'],
      scopeOrg: orgA,
    } as unknown as SessionAuth;
    const stores = { sessions: { resolve: async () => shared } } as unknown as AuthStores;
    const resolveIn = async () => {
      const c = { var: { orgSso: 'scoped' }, set: () => undefined } as unknown as Parameters<
        typeof fenceOrgSessions
      >[0];
      return (await fenceOrgSessions(c, stores).sessions.resolve('x')) as SessionAuth;
    };
    const [first, second] = [await resolveIn(), await resolveIn()];
    expect(first.orgCheck).not.toBe(second.orgCheck);
    expect(shared.orgCheck).toBeUndefined();
  });
});

describe('org sign-on: the session store', () => {
  const resolveWith = (session: Partial<SessionAuth>, orgSso?: 'scoped' | 'open') => {
    const stores = {
      sessions: { resolve: async () => ({ kind: 'session', ...session }) },
    } as unknown as AuthStores;
    const c = { var: { orgSso }, set: () => undefined } as unknown as Parameters<
      typeof fenceOrgSessions
    >[0];
    return fenceOrgSessions(c, stores).sessions.resolve('x');
  };

  it('refuses a scoped session on an undeclared request', async () => {
    await expect(resolveWith({ roles: ['user'], scopeOrg: orgA })).rejects.toMatchObject({
      code: 'ORG_SSO_SCOPE',
    });
    expect(await resolveWith({ roles: ['user'], scopeOrg: orgA }, 'scoped')).toBeTruthy();
    expect(await resolveWith({ roles: ['admin'] })).toBeTruthy();
  });

  it('refuses a scoped session that holds any role but user', async () => {
    for (const roles of [['admin'], ['user', 'admin'], ['personal'], []]) {
      await expect(
        resolveWith({ roles: roles as SessionAuth['roles'], scopeOrg: orgA }, 'scoped'),
      ).rejects.toMatchObject({ code: 'ORG_SSO_SCOPE' });
    }
  });

  it('leaves the session endpoint and sign-out open, and refuses sign-out everywhere', async () => {
    const session = await call('get', '/api/v1/session', sso());
    expect(session.status).toBe(200);
    expect(((await session.json()) as { authenticated: boolean }).authenticated).toBe(true);
    const out = await call('post', '/auth/logout', {
      ...sso(),
      accept: 'application/json',
    });
    expect(out.status).toBe(200);
    await expectProblem(
      await call('post', '/auth/logout?all=1', { ...sso(), accept: 'application/json' }),
      403,
      'ORG_SSO_SCOPE',
    );
  });

  it('fences the sign-in continuation', async () => {
    await expectProblem(await call('get', '/auth/sign-in/continue', sso()), 403, 'ORG_SSO_SCOPE');
  });
});

describe('org sign-on: a member token', () => {
  it('never carries an org sign-on fence', async () => {
    const session = { kind: 'session', roles: ['user'], scopeOrg: orgA } as unknown as SessionAuth;
    await expect(
      admitTokenSession({} as never, session, { sessionKind: 'tenant', ownOnlyAdmitted: false }),
    ).rejects.toMatchObject({ code: 'ORG_SSO_SCOPE' });
  });
});

describe('org sign-on: service contexts', () => {
  it('carries the fence into a context built before the session resolved', async () => {
    early = undefined;
    expect((await call('get', '/api/v1/probe/early', sso())).status).toBe(200);
    expect((early as ServiceContext | undefined)?.scope?.orgId).toBe(orgA);
    early = undefined;
    expect((await call('get', '/api/v1/probe/early', fake.user(userId))).status).toBe(200);
    expect((early as ServiceContext | undefined)?.scope).toBeUndefined();
  });

  it('is unscoped for a context with no request', async () => {
    const { createJobContext } = await import('./service-context.ts');
    expect(createJobContext(env, 'test').scope).toBeUndefined();
  });
});
