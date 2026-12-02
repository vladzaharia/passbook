import { env } from 'cloudflare:workers';
import { Hono } from 'hono';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { fakeAuth } from '../../../test/helpers/fake-auth.ts';
import { requireCaller } from './auth.ts';
import { type AppBindings, requestContext } from './context.ts';
import type { AppEnv } from './env.ts';
import { handleError } from './error-handler.ts';

const points: { indexes?: string[]; blobs?: string[] }[] = [];
const events = { writeDataPoint: (p: (typeof points)[number]) => void points.push(p) };

async function call(
  path: string,
  pick: (f: ReturnType<typeof fakeAuth>) => Record<string, string>,
) {
  const fake = fakeAuth('https://wallet.test');
  const app = new Hono<AppBindings>();
  app.use('*', requestContext({ stores: fake.stores }));
  app.onError(handleError);
  app.get('/api/v1/x', requireCaller({ scope: 'passes:read' }), (c) => c.json({}));
  app.use('/api/v1/nested/*', requireCaller({ scope: 'passes:read' }));
  app.get('/api/v1/nested/x', requireCaller({ scope: 'passes:read' }), (c) => c.json({}));
  app.get('/api/v1/plat', requireCaller({ platform: 'platform:orgs', key: true }), (c) =>
    c.json({}),
  );
  app.get(
    '/api/v1/own',
    requireCaller({ scope: 'passes:read', platformKeys: 'own', signIn: 'any' } as const),
    (c) => c.json({}),
  );
  app.get('/other', requireCaller({ scope: 'passes:read' }), (c) => c.json({}));
  const res = await app.request(`https://wallet.test${path}`, { headers: pick(fake) }, {
    ...(env as AppEnv),
    EVENTS: events,
  } as AppEnv);
  return res.status;
}

const apiCalls = () => points.filter((p) => p.blobs?.[0] === 'api.call');

afterEach(() => {
  points.length = 0;
  vi.restoreAllMocks();
});

describe('api.call meter', () => {
  it('writes one point with the org and live mode for an API key', async () => {
    await call('/api/v1/x', (f) => f.apiKey({ orgId: 'org-1', scopes: ['passes:read'] }));
    expect(apiCalls()).toHaveLength(1);
    expect(apiCalls()[0]?.blobs?.slice(0, 2)).toEqual(['api.call', 'org-1']);
    expect(apiCalls()[0]?.blobs?.[5]).toBe('live');
  });

  it('carries mode test for a Test key', async () => {
    await call('/api/v1/x', (f) =>
      f.apiKey({ orgId: 'org-1', scopes: ['passes:read'], mode: 'test' }),
    );
    expect(apiCalls()[0]?.blobs?.[5]).toBe('test');
  });

  it('counts a request refused after the key resolves', async () => {
    const status = await call('/api/v1/x', (f) =>
      f.apiKey({ orgId: 'org-1', scopes: ['scans:write'] }),
    );
    expect(status).toBe(403);
    expect(apiCalls()).toHaveLength(1);
  });

  it('writes none outside /api/v1', async () => {
    await call('/other', (f) => f.apiKey({ orgId: 'org-1', scopes: ['passes:read'] }));
    expect(apiCalls()).toHaveLength(0);
  });

  it('writes none for a session', async () => {
    await call('/api/v1/x', (f) => f.admin());
    expect(apiCalls()).toHaveLength(0);
  });

  it('writes none for a scanner', async () => {
    await call('/api/v1/x', (f) => f.scanner());
    expect(apiCalls()).toHaveLength(0);
  });

  it('writes none for an unknown key (401)', async () => {
    const status = await call('/api/v1/x', () => ({ authorization: 'Bearer wlt_nope_nope' }));
    expect(status).toBe(401);
    expect(apiCalls()).toHaveLength(0);
  });

  it('writes none without credentials (401)', async () => {
    expect(await call('/api/v1/x', () => ({}))).toBe(401);
    expect(apiCalls()).toHaveLength(0);
  });

  it('writes one point when a router guard and a route guard both run', async () => {
    await call('/api/v1/nested/x', (f) => f.apiKey({ orgId: 'org-1', scopes: ['passes:read'] }));
    expect(apiCalls()).toHaveLength(1);
  });

  it('writes none for a Platform key on a platform route', async () => {
    await call('/api/v1/plat', (f) => f.platformKey({ scopes: ['platform:orgs'] }));
    expect(apiCalls()).toHaveLength(0);
  });

  it('writes none for a Platform key on a platformKeys own route', async () => {
    await call('/api/v1/own', (f) => f.platformKey({ scopes: ['passes:read', 'platform:read'] }));
    expect(apiCalls()).toHaveLength(0);
  });
});
