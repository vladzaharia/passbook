import { Hono } from 'hono';
import { describe, expect, it, vi } from 'vitest';
import { makeEnv } from '../../../test/helpers/index.ts';
import { heldStepUpUser } from '../modules/auth/step-up.ts';
import {
  getOrgAccess,
  listMyOrgMemberships,
  requireOrgCapability,
} from '../modules/orgs/access.ts';
import { OrgActor, orgActorOf } from '../modules/orgs/org-actor.ts';
import { SESSION_COOKIE } from './auth.ts';
import { fenceOrgSessions } from './auth-org-scope.ts';
import type { AuthStores, SessionAuth } from './auth-types.ts';
import type { AppBindings } from './context.ts';
import { createServiceContext } from './service-context.ts';

const scoped: SessionAuth = {
  kind: 'session',
  userId: 'u1',
  sessionId: 's1',
  roles: ['user'],
  csrfSecret: 'c',
  amr: 'magic_link',
  client: 'web',
  consoleUntil: null,
  authTime: 1,
  mode: 'live',
  scopeOrg: 'org-a',
};

vi.mock('../modules/auth/sessions.ts', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../modules/auth/sessions.ts')>()),
  resolveSessionByHash: async () => ({ ...scoped, expiresAt: Number.MAX_SAFE_INTEGER }),
}));
vi.mock('../modules/operations/repo.ts', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../modules/operations/repo.ts')>()),
  rowById: async () => ({ actor_session: 'hash' }),
}));

describe('org sign-on: direct session resolvers', () => {
  it('a request-time caller goes through the fenced store and refuses a scoped session', async () => {
    const app = new Hono<AppBindings>();
    app.get('/x', async (c) => {
      const stores = { sessions: { resolve: async () => scoped } } as unknown as AuthStores;
      c.set('stores', fenceOrgSessions(c, stores));
      try {
        await heldStepUpUser(c);
        return c.text('resolved');
      } catch {
        return c.text('refused', 403);
      }
    });
    const res = await app.request('/x', { headers: { cookie: `${SESSION_COOKIE}=abc` } });
    expect(await res.text()).toBe('refused');
  });

  it('a second resolve in another org throws and the first scope holds', async () => {
    const app = new Hono<AppBindings>();
    app.get('/x', async (c) => {
      c.set('orgSso', 'scoped');
      let next = 'org-a';
      const stores = {
        sessions: { resolve: async () => ({ ...scoped, scopeOrg: next }) },
      } as unknown as AuthStores;
      const fenced = fenceOrgSessions(c, stores);
      await fenced.sessions.resolve('abc');
      next = 'org-b';
      const status = await fenced.sessions.resolve('abc').then(
        () => 200,
        () => 403,
      );
      return c.text(`${status} ${c.var.orgScope?.orgId}`);
    });
    const res = await app.request('/x');
    expect(await res.text()).toBe('403 org-a');
  });

  it('a job-time caller refuses a scoped session row', async () => {
    const { operationRunners } = await import('../modules/developer/operations.ts');
    const env = await makeEnv();
    const run = operationRunners['sandbox.create']?.run;
    await expect(
      run?.(createServiceContext(env), { id: 'op1', steps: [], attempt: 1 } as never, {} as never),
    ).rejects.toMatchObject({ status: 403 });
  });
});

describe('getOrgAccess under an org sign-on scope', () => {
  it('marks the check done only when the org matches', async () => {
    const env = await makeEnv();
    const check = { done: false };
    const ctx = createServiceContext(env);
    const actor = orgActorOf({ kind: 'session', userId: 'u1', scopeOrg: 'org-a', orgCheck: check });
    expect(await getOrgAccess(ctx, actor, 'org-b')).toBeNull();
    expect(check.done).toBe(false);
    await getOrgAccess(ctx, actor, 'org-a');
    expect(check.done).toBe(true);
  });
});

describe('OrgActor construction', () => {
  it('refuses a literal and a non-session principal', () => {
    // @ts-expect-error a literal is not an OrgActor: only orgActorOf and OrgActor.unscoped build one
    const literal: OrgActor = { userId: 'u1', scopeOrg: null };
    // @ts-expect-error orgActorOf takes a session, not any { userId }
    orgActorOf({ userId: 'u1' });
    expect(literal.userId).toBe('u1');
  });
});

describe('the request org scope and the actor must agree', () => {
  it('fails closed at each choke point when they differ', async () => {
    const env = await makeEnv();
    const scoped = {
      ...createServiceContext(env),
      orgScope: () => ({ orgId: 'org-a', check: { done: false } }),
    };
    const other = orgActorOf({ kind: 'session', userId: 'u1', scopeOrg: 'org-b' });
    for (const actor of [other, OrgActor.unscoped('u1')]) {
      await expect(getOrgAccess(scoped, actor, 'org-a')).rejects.toMatchObject({ status: 403 });
      await expect(requireOrgCapability(scoped, actor, 'org-a', 'org:read')).rejects.toMatchObject({
        status: 403,
      });
      await expect(listMyOrgMemberships(scoped, actor)).rejects.toMatchObject({ status: 403 });
    }
    const same = orgActorOf({ kind: 'session', userId: 'u1', scopeOrg: 'org-a' });
    await expect(getOrgAccess(scoped, same, 'org-b')).resolves.toBeNull();
  });
});
