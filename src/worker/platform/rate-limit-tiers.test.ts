import { Hono } from 'hono';
import { describe, expect, it } from 'vitest';
import {
  fakeAuth,
  fakeRateLimiter,
  fixtures,
  makeApiKey,
  makeEnv,
  makeOrg,
} from '../../../test/helpers/index.ts';
import { createApp } from '../app.ts';
import { createApiKeyStore } from '../modules/api-keys/service.ts';
import type { AppBindings } from './context.ts';
import { handleError } from './error-handler.ts';
import {
  API_ORG_LIMIT,
  apiKeyRateHeaders,
  apiRateTier,
  enforceApiKeyRate,
  tierLimit,
} from './rate-limit.ts';

const keyApp = (env: Awaited<ReturnType<typeof makeEnv>>) => {
  const app = new Hono<AppBindings>();
  app.onError((e, c) => handleError(e, c) as Response);
  app.use('*', apiKeyRateHeaders);
  app.get('/x', async (c) => {
    const raw = c.req.header('authorization')?.slice(7) ?? '';
    const auth = await createApiKeyStore(env).resolve(raw);
    if (auth) c.set('auth', auth);
    return c.json({ ok: true });
  });
  return app;
};

describe('tiers', () => {
  it('reads the stored tier, then the env default, then t600', async () => {
    const env = await makeEnv({ API_RATE_TIER_DEFAULT: 't3000' } as never);
    expect(apiRateTier('t12000', env)).toBe('t12000');
    expect(apiRateTier(null, env)).toBe('t3000');
    expect(apiRateTier('nope', env)).toBe('t3000');
    expect(apiRateTier(undefined, await makeEnv())).toBe('t600');
  });

  it('caps a key at its plan, and at t600 when the plan is missing', async () => {
    const env = await makeEnv();
    expect(apiRateTier('t12000', env, { rateTier: 't3000' })).toBe('t3000');
    expect(apiRateTier('t120', env, { rateTier: 't3000' })).toBe('t120');
    expect(apiRateTier(null, env, { rateTier: 't60' })).toBe('t60');
    expect(apiRateTier('t6000', env, { rateTier: 'nope' })).toBe('t600');
    expect(apiRateTier('t6000', env)).toBe('t6000');
  });

  it('runs a key with no stored tier at the plan tier', async () => {
    const env = await makeEnv();
    expect(apiRateTier(null, env, { rateTier: 't3000' })).toBe('t3000');
    expect(apiRateTier(null, env, { rateTier: 't60' })).toBe('t60');
  });

  it('runs a null-tier key at its plan over HTTP: Stub 60, Backstage 3000', async () => {
    for (const [preset, limit] of [
      ['trial', '60'],
      ['business', '3000'],
    ] as const) {
      const env = await makeEnv();
      const f = fixtures(env);
      const org = await makeOrg(f, { preset });
      const key = await makeApiKey(f, { orgId: org.id });
      const res = await keyApp(env).request('/x', { headers: key.headers }, env);
      expect(res.status).toBe(200);
      expect(res.headers.get('ratelimit-limit'), preset).toBe(limit);
    }
  });

  it('charges each tier its own binding with its own limit', async () => {
    const bindings = {
      t60: 'RL_API_KEY_T60',
      t120: 'RL_API_KEY_T120',
      t600: 'RL_API_KEY',
      t3000: 'RL_API_KEY_HIGH',
      t6000: 'RL_API_KEY_T6000',
      t12000: 'RL_API_KEY_BULK',
    } as const;
    for (const [tier, name] of Object.entries(bindings)) {
      const fakes = Object.fromEntries(
        Object.values(bindings).map((n) => [n, fakeRateLimiter({ limit: 100 })]),
      );
      const env = await makeEnv(fakes);
      await enforceApiKeyRate(env, { keyId: 'k', orgId: null }, tier, { rateTier: 't12000' });
      expect(fakes[name]?.counts.get('key:k')).toBe(1);
      expect(tierLimit(tier as keyof typeof bindings)).toBe(Number(tier.slice(1)));
    }
  });

  it('charges each org rate its own binding with its own limit', async () => {
    const bindings = {
      t120: 'RL_API_ORG_T120',
      t240: 'RL_API_ORG_T240',
      t1200: 'RL_API_ORG_T1200',
      t6000: 'RL_API_ORG',
      t12000: 'RL_API_ORG_T12000',
    } as const;
    for (const [rate, name] of Object.entries(bindings)) {
      const fakes = Object.fromEntries(
        Object.values(bindings).map((n) => [n, fakeRateLimiter({ limit: 100 })]),
      );
      const env = await makeEnv(fakes);
      await enforceApiKeyRate(env, { keyId: 'k', orgId: 'o' }, null, { orgRate: rate });
      expect(fakes[name]?.counts.get('org:o')).toBe(1);
      const spent = await makeEnv({ ...fakes, [name]: fakeRateLimiter({ limit: 0 }) });
      await expect(
        enforceApiKeyRate(spent, { keyId: 'k', orgId: 'o' }, null, { orgRate: rate }),
      ).rejects.toMatchObject({ status: 429 });
    }
  });

  it('sends the plan-capped limit, not the key own tier above it', async () => {
    const env = await makeEnv();
    const f = fixtures(env);
    const org = await makeOrg(f, { preset: 'starter' });
    const key = await makeApiKey(f, { orgId: org.id, rateTier: 't12000' });
    const res = await keyApp(env).request('/x', { headers: key.headers }, env);
    expect(res.headers.get('ratelimit-limit')).toBe('120');
  });

  it('sends the limit of each tier on every key response', async () => {
    for (const [tier, limit] of [
      ['t60', '60'],
      ['t120', '120'],
      ['t600', '600'],
      ['t3000', '3000'],
      ['t6000', '6000'],
      ['t12000', '12000'],
    ] as const) {
      const env = await makeEnv();
      const org = await makeOrg(fixtures(env));
      const key = await makeApiKey(fixtures(env), { orgId: org.id, rateTier: tier });
      const res = await keyApp(env).request('/x', { headers: key.headers }, env);
      expect(res.status).toBe(200);
      expect(res.headers.get('ratelimit-limit')).toBe(limit);
      expect(res.headers.get('ratelimit-policy')).toBe(`${limit};w=60`);
      expect(res.headers.get('ratelimit-reset')).toMatch(/^\d+$/);
    }
  });

  it('charges the tier binding, not the standard one', async () => {
    const high = fakeRateLimiter({ limit: 100 });
    const std = fakeRateLimiter({ limit: 100 });
    const env = await makeEnv({ RL_API_KEY: std, RL_API_KEY_HIGH: high });
    await enforceApiKeyRate(env, { keyId: 'k1', orgId: null }, 't3000');
    expect(high.counts.get('key:k1')).toBe(1);
    expect(std.counts.size).toBe(0);
  });
});

describe('org cap', () => {
  it('stops a second key once the org budget is spent, and spares other orgs', async () => {
    const org = fakeRateLimiter({ limit: 3 });
    const env = await makeEnv({ RL_API_KEY: fakeRateLimiter({ limit: 100 }), RL_API_ORG: org });
    const f = fixtures(env);
    const o = await makeOrg(f, { preset: 'business' });
    const other = await makeOrg(f, { preset: 'business' });
    const a = await makeApiKey(f, { orgId: o.id });
    const b = await makeApiKey(f, { orgId: o.id });
    const c = await makeApiKey(f, { orgId: other.id });
    const app = keyApp(env);
    const status = async (k: { headers: Record<string, string> }) =>
      (await app.request('/x', { headers: k.headers }, env)).status;
    expect([await status(a), await status(b), await status(a)]).toEqual([200, 200, 200]);
    expect(await status(b)).toBe(429);
    expect(await status(c)).toBe(200);
  });

  it('answers 429 problem+json with the wait and the org policy', async () => {
    const env = await makeEnv({ RL_API_ORG: fakeRateLimiter({ limit: 0 }) });
    const f = fixtures(env);
    const k = await makeApiKey(f, { orgId: (await makeOrg(f, { preset: 'business' })).id });
    const res = await keyApp(env).request('/x', { headers: k.headers }, env);
    expect(res.status).toBe(429);
    expect(res.headers.get('content-type')).toContain('application/problem+json');
    expect(res.headers.get('retry-after')).toMatch(/^[1-9]\d*$/);
    expect(res.headers.get('ratelimit-remaining')).toBe('0');
    // Business is on org rate t6000, the RL_API_ORG binding.
    expect(res.headers.get('ratelimit-policy')).toBe('6000;w=60');
    expect(await res.json()).toMatchObject({ code: 'RATE_LIMITED', status: 429 });
  });

  it('does not spend the org budget when the key is over its own', async () => {
    const org = fakeRateLimiter({ limit: 100 });
    const env = await makeEnv({ RL_API_KEY: fakeRateLimiter({ limit: 0 }), RL_API_ORG: org });
    await expect(enforceApiKeyRate(env, { keyId: 'k', orgId: 'o' }, null)).rejects.toMatchObject({
      status: 429,
    });
    expect(org.counts.size).toBe(0);
  });

  it('falls back to the lowest org rate when the plan has no valid one', async () => {
    for (const plan of [{}, { orgRate: 'nope' }, { orgRate: undefined }]) {
      const lowest = fakeRateLimiter({ limit: 100 });
      const top = fakeRateLimiter({ limit: 100 });
      const env = await makeEnv({ RL_API_ORG_T120: lowest, RL_API_ORG: top });
      await enforceApiKeyRate(env, { keyId: 'k', orgId: 'o' }, null, plan);
      expect(lowest.counts.get('org:o')).toBe(1);
      expect(top.counts.size).toBe(0);
    }
    expect(API_ORG_LIMIT).toBe(120);
  });

  it('exempts platform keys from the org cap', async () => {
    const org = fakeRateLimiter({ limit: 0 });
    const env = await makeEnv({ RL_API_ORG: org });
    await enforceApiKeyRate(env, { keyId: 'p', orgId: null }, null);
    expect(org.counts.size).toBe(0);
  });
});

describe('session traffic', () => {
  it('is not charged and gets no rate headers', async () => {
    const std = fakeRateLimiter({ limit: 0 });
    const org = fakeRateLimiter({ limit: 0 });
    const env = await makeEnv({ RL_API_KEY: std, RL_API_ORG: org });
    const fake = fakeAuth();
    const res = await createApp({ stores: fake.stores }).request(
      '/api/v1/passes',
      { headers: fake.admin() },
      env,
    );
    expect(res.status).not.toBe(429);
    expect(res.headers.get('ratelimit-policy')).toBeNull();
    expect(std.counts.size + org.counts.size).toBe(0);
  });
});
