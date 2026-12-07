import { env } from 'cloudflare:workers';
import { Hono } from 'hono';
import { beforeAll, describe, expect, it } from 'vitest';
import { fakeAuth } from '../../../test/helpers/fake-auth.ts';
import { ROLE_PRESETS } from './api-scopes.ts';
import { requireCaller } from './auth.ts';
import { type AppBindings, requestContext } from './context.ts';
import { run } from './db.ts';
import type { AppEnv } from './env.ts';
import { handleError } from './error-handler.ts';
import { moneyOf, stepUpOf } from './sign-in-guard.ts';

const ORIGIN = 'https://wallet.test';

beforeAll(async () => {
  await run(
    env.DB,
    "INSERT OR IGNORE INTO orgs (id, slug, name, created_at, updated_at) VALUES ('org-1', 'org-1', 'Org 1', 1, 1)",
  );
  await run(
    env.DB,
    "INSERT OR IGNORE INTO org_entitlements (org_id, preset, updated_at) VALUES ('org-1', 'legacy', 1)",
  );
});
const MIN = 60_000;

async function call(
  auth: Parameters<typeof requireCaller>[0],
  headers: Record<string, string>,
  fake = fakeAuth(ORIGIN),
) {
  const app = new Hono<AppBindings>();
  app.use('*', requestContext({ stores: fake.stores }));
  app.onError(handleError);
  app.get('/api/v1/x', requireCaller(auth), (c) => c.json({ ok: true }));
  const res = await app.request(`${ORIGIN}/api/v1/x`, { headers }, env as AppEnv);
  return { status: res.status, body: (await res.json()) as Record<string, unknown> };
}

describe('money flag on a platform route', () => {
  const auth = { platform: 'platform:billing', key: true, money: true } as const;

  it('refuses a Platform key without the money scope', async () => {
    const fake = fakeAuth(ORIGIN);
    const { status, body } = await call(
      auth,
      fake.platformKey({ scopes: ['platform:billing'] }),
      fake,
    );
    expect(status).toBe(403);
    expect(body.code).toBe('MONEY_SCOPE_REQUIRED');
  });

  it('admits a Platform key with the money scope', async () => {
    const fake = fakeAuth(ORIGIN);
    const { status } = await call(
      auth,
      fake.platformKey({ scopes: ['platform:billing', 'platform:billing.money'] }),
      fake,
    );
    expect(status).toBe(200);
  });

  it('asks a stale session to sign in again', async () => {
    const fake = fakeAuth(ORIGIN);
    const stale = fake.session({
      userId: 'admin-1',
      roles: ['admin', 'user'],
      authTime: Date.now() - 11 * MIN,
    });
    const { status, body } = await call(auth, stale, fake);
    expect(status).toBe(403);
    expect(body.code).toBe('STEP_UP_REQUIRED');
  });

  it('admits a fresh session', async () => {
    const fake = fakeAuth(ORIGIN);
    const { status } = await call(auth, fake.admin(), fake);
    expect(status).toBe(200);
  });

  it('lets a call whose `when` is false pass without the money scope or a fresh sign-in', async () => {
    const conditional = {
      platform: 'platform:billing',
      key: true,
      money: { when: () => false },
    } as const;
    const fake = fakeAuth(ORIGIN);
    expect(
      (await call(conditional, fake.platformKey({ scopes: ['platform:billing'] }), fake)).status,
    ).toBe(200);
    const stale = fake.session({
      userId: 'admin-1',
      roles: ['admin', 'user'],
      authTime: Date.now() - 60 * MIN,
    });
    expect((await call(conditional, stale, fake)).status).toBe(200);
  });

  it('enforces a `when` that is true', async () => {
    const conditional = {
      platform: 'platform:billing',
      key: true,
      money: { when: () => true },
    } as const;
    const fake = fakeAuth(ORIGIN);
    const { body } = await call(
      conditional,
      fake.platformKey({ scopes: ['platform:billing'] }),
      fake,
    );
    expect(body.code).toBe('MONEY_SCOPE_REQUIRED');
  });
});

describe('money with platformKeys own', () => {
  it('is refused when the route is built', () => {
    expect(() =>
      requireCaller({
        scope: 'passes:read',
        capability: 'passes:read',
        platformKeys: 'own',
        money: true,
      } as never),
    ).toThrow(/platformKeys/);
  });
});

describe('money flag on a tenant route', () => {
  const auth = { scope: 'passes:read', capability: 'passes:read', money: true } as const;

  it('refuses a key without billing:write', async () => {
    const fake = fakeAuth(ORIGIN);
    const { status, body } = await call(
      auth,
      fake.apiKey({ orgId: 'org-1', scopes: ['passes:read'] }),
      fake,
    );
    expect(status).toBe(403);
    expect(body.code).toBe('MONEY_SCOPE_REQUIRED');
  });

  it('refuses a personal key even with billing:write', async () => {
    const fake = fakeAuth(ORIGIN);
    const { status, body } = await call(
      auth,
      fake.apiKey({
        orgId: 'org-1',
        keyKind: 'personal',
        scopes: ['passes:read', 'billing:write'],
      }),
      fake,
    );
    expect(status).toBe(403);
    expect(body.code).toBe('MONEY_SCOPE_REQUIRED');
  });

  it('admits a key that names billing:write', async () => {
    const fake = fakeAuth(ORIGIN);
    const { status, body } = await call(
      auth,
      fake.apiKey({ orgId: 'org-1', scopes: ['passes:read', 'billing:write'] }),
      fake,
    );
    expect(body).toEqual({ ok: true });
    expect(status).toBe(200);
  });
});

describe('billing:write', () => {
  it('is in no role preset', () => {
    for (const [role, scopes] of Object.entries(ROLE_PRESETS))
      expect(scopes, role).not.toContain('billing:write');
  });

  it('is not on a route that sets both money and its own step-up', () => {
    expect(() =>
      requireCaller({
        scope: 'passes:read',
        capability: 'passes:read',
        money: true,
        stepUp: { maxAgeSec: 60 },
      }),
    ).toThrow(/money/);
  });

  it('is declared on the guard', () => {
    const guard = requireCaller({ platform: 'platform:billing', key: true, money: true });
    expect(moneyOf(guard)).toEqual({ conditional: false });
    expect(stepUpOf(guard)?.maxAgeSec).toBe(600);
  });
});
