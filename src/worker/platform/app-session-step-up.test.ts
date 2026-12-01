import { env } from 'cloudflare:workers';
import { Hono } from 'hono';
import { describe, expect, it } from 'vitest';
import { fakeAuth } from '../../../test/helpers/fake-auth.ts';
import { requireCaller } from './auth.ts';
import { type AppBindings, requestContext } from './context.ts';
import type { AppEnv } from './env.ts';
import { handleError } from './error-handler.ts';

const ORIGIN = 'https://wallet.test';
const MIN = 60_000;
const auth = { human: true, stepUp: { maxAgeSec: 600 } } as const;

/** The fake store's sessions, marked as the given client. */
function asClient(client: 'app' | 'web') {
  const fake = fakeAuth(ORIGIN);
  const resolve = fake.stores.sessions.resolve.bind(fake.stores.sessions);
  fake.stores.sessions.resolve = async (...args) => {
    const s = await resolve(...args);
    return s ? { ...s, client } : s;
  };
  return fake;
}

async function call(path: string, client: 'app' | 'web', ageMin: number) {
  const fake = asClient(client);
  const app = new Hono<AppBindings>();
  app.use('*', requestContext({ stores: fake.stores }));
  app.onError(handleError);
  app.get('/api/v1/session', requireCaller(auth), (c) => c.json({ ok: true }));
  app.get('/api/v1/api-keys', requireCaller(auth), (c) => c.json({ ok: true }));
  const res = await app.request(
    `${ORIGIN}${path}`,
    { headers: fake.session({ authTime: Date.now() - ageMin * MIN }) },
    env as AppEnv,
  );
  return { status: res.status, body: (await res.json()) as { code?: string } };
}

describe('step-up for an app session', () => {
  it('keeps the fresh sign-in rule on an allowed route', async () => {
    expect((await call('/api/v1/session', 'app', 5)).status).toBe(200);
  });

  it('keeps the stale sign-in rule on an allowed route', async () => {
    const { status, body } = await call('/api/v1/session', 'app', 11);
    expect(status).toBe(403);
    expect(body.code).toBe('STEP_UP_REQUIRED');
  });

  it('answers APP_SESSION_SCOPE, not a step-up prompt, outside the allowlist', async () => {
    for (const age of [5, 11]) {
      const { status, body } = await call('/api/v1/api-keys', 'app', age);
      expect(status).toBe(403);
      expect(body.code).toBe('APP_SESSION_SCOPE');
    }
  });

  it('leaves a web session on the same route to the step-up rule', async () => {
    expect((await call('/api/v1/api-keys', 'web', 5)).status).toBe(200);
  });
});
