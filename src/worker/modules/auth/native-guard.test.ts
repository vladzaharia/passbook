import { afterEach, describe, expect, it, vi } from 'vitest';
import { UnavailableError } from '../../platform/errors.ts';
import { OIDC_COOKIE } from './cookies.ts';
import {
  exchange,
  exchangeRun,
  nativeSignIn,
  newPkce,
  resetFlows,
  sessionRows,
  setCookies,
  startQuery,
} from './native-test-fixtures.ts';
import { NATIVE_STATE_PREFIX, resetOidcClientCaches } from './oidc-client.ts';
import { setOidcTrust } from './oidc-trust-test-fixtures.ts';
import { authRoutes } from './routes.ts';
import { fakeLimiter, harness, ISSUER, type Jar, type TestHarness } from './test-support.ts';

let h: TestHarness;
let realDb: TestHarness['env']['DB'];
let lines: string[];

async function setup(overrides: Record<string, string> = {}) {
  await resetOidcClientCaches(ISSUER);
  h = await harness({ OIDC_REQUIRE_AMR: '', OIDC_NATIVE_REQUIRE_AMR: 'phr', ...overrides });
  realDb = h.env.DB;
  await setOidcTrust(h.env.DB, true);
  await resetFlows(h);
  lines = [];
  for (const level of ['log', 'info', 'warn', 'error'] as const)
    vi.spyOn(console, level).mockImplementation((...a: unknown[]) => {
      lines.push(a.map(String).join(' '));
    });
}
afterEach(() => {
  h.env.DB = realDb;
  h.restore();
  vi.restoreAllMocks();
});

/** Makes every statement that mentions `table` throw `error`. */
function failTable(table: string, error: Error) {
  h.env.DB = new Proxy(realDb, {
    get(target, key) {
      if (key === 'prepare')
        return (sql: string) => {
          if (sql.includes(table)) throw error;
          return target.prepare(sql);
        };
      const value = Reflect.get(target, key);
      return typeof value === 'function' ? value.bind(target) : value;
    },
  });
}

async function expectRefusal(res: Response, status: number) {
  expect(res.status).toBe(status);
  const body = await res.text();
  expect(body).toMatch(/Sign-in (unavailable|expired)/);
  expect(body).not.toContain('/login');
  expect(body).not.toContain('/auth/oidc/start');
  expect(setCookies(res).filter((name) => name !== OIDC_COOKIE)).toEqual([]);
  expect(res.headers.get('set-cookie') ?? '').not.toMatch(/wallet_session|sid/i);
}

const logged = (code: string) =>
  lines.some((l) => l.includes('auth.native_failed') && l.includes(code));
const nativeCallback = `/auth/oidc/callback?code=${'x'.repeat(20)}&state=${NATIVE_STATE_PREFIX}${'a'.repeat(32)}`;
const withBinding = (): Jar => new Map([[OIDC_COOKIE, 'b'.repeat(43)]]);

async function validExchange() {
  const p = await newPkce();
  return exchange(h, { code: 'c'.repeat(43), verifier: p.verifier, binding: p.binding });
}

describe('native routes end in the native refusal page', () => {
  it('exchange: rate limit refuses with 429', async () => {
    await setup({ RL_LOGIN: fakeLimiter(0) as unknown as string });
    const { res } = await validExchange();
    await expectRefusal(res, 429);
    expect(logged('RATE_LIMITED')).toBe(true);
  });

  it('exchange: a plain Error is a 500', async () => {
    await setup();
    failTable('auth_native_flows', new Error('boom'));
    const { res } = await validExchange();
    await expectRefusal(res, 500);
    expect(lines.some((l) => l.includes('auth.native_failed'))).toBe(true);
  });

  it('exchange: an unrecognised AppError keeps its status', async () => {
    await setup();
    failTable('auth_native_flows', new UnavailableError('down', 'SOMETHING_ELSE'));
    const { res } = await validExchange();
    await expectRefusal(res, 503);
    expect(logged('SOMETHING_ELSE')).toBe(true);
  });

  it('start: a rate limit and a bad query', async () => {
    await setup({ RL_LOGIN: fakeLimiter(0) as unknown as string });
    const q = startQuery(await newPkce());
    await expectRefusal(await h.call(`/auth/native/start?${q}`), 429);
    h.env.RL_LOGIN = fakeLimiter(1000) as unknown as RateLimit;
    await expectRefusal(await h.call('/auth/native/start?challenge=x'), 400);
    expect(logged('NATIVE_REQUEST_INVALID')).toBe(true);
  });

  it('return: a bad query', async () => {
    await setup();
    await expectRefusal(await h.call('/auth/native/return?code=x'), 400);
  });

  it('an unknown path and a wrong method get the native page', async () => {
    await setup();
    await expectRefusal(await h.call('/auth/native/nope'), 404);
    await expectRefusal(await h.call('/auth/native/start', { method: 'POST', bare: true }), 404);
  });

  it('an oversized exchange body gets the native page', async () => {
    await setup();
    const res = await h.call('/auth/native/exchange', {
      method: 'POST',
      bare: true,
      headers: {
        'content-type': 'application/x-www-form-urlencoded',
        'user-agent': 'PassBookStaff/1.0 (ios)',
      },
      body: `code=${'a'.repeat(300 * 1024)}`,
    });
    await expectRefusal(res, 413);
  });

  it('a failure after the session is made revokes it and sets no cookie', async () => {
    await setup();
    const user = {
      sub: 'rv-1',
      email: 'rv1@example.test',
      name: 'P',
      groups: ['wallet_users'],
      amr: ['phr'],
    };
    const r = await nativeSignIn(h, user);
    failTable('m.revoked_at IS NULL', new Error('boom'));
    const { res } = await exchangeRun(h, r);
    await expectRefusal(res, 500);
    h.env.DB = realDb;
    expect(await sessionRows(h)).toEqual([]);
  });

  it('logs a plain error by name only', async () => {
    await setup();
    failTable('auth_native_flows', new Error('secret-input-echo'));
    await validExchange();
    const ours = lines.filter((l) => l.includes('auth.native_failed'));
    expect(ours).toHaveLength(1);
    expect(ours[0]).not.toContain('secret-input-echo');
  });

  it('every /auth/native route sits behind the guard', () => {
    const routes = authRoutes.routes;
    const guardAt = routes.findIndex((r) => r.path === '/native/*' && r.method === 'ALL');
    expect(guardAt).toBeGreaterThanOrEqual(0);
    const native = routes
      .map((r, i) => ({ ...r, i }))
      .filter((r) => r.path.startsWith('/native/') && r.path !== '/native/*');
    expect(native.length).toBeGreaterThanOrEqual(3);
    for (const r of native) expect(r.i).toBeGreaterThan(guardAt);
  });
});

describe('a native-prefixed callback ends in the native refusal page', () => {
  it('rate limit', async () => {
    await setup({ RL_LOGIN: fakeLimiter(0) as unknown as string });
    await expectRefusal(await h.call(nativeCallback, { cookies: withBinding() }), 429);
    expect(logged('RATE_LIMITED')).toBe(true);
  });

  it('provider not configured', async () => {
    await setup({ OIDC_ISSUER: '' });
    await expectRefusal(await h.call(nativeCallback, { cookies: withBinding() }), 503);
    expect(logged('OIDC_UNCONFIGURED')).toBe(true);
  });

  it('a database failure', async () => {
    await setup();
    failTable('oidc_flows', new Error('boom'));
    await expectRefusal(await h.call(nativeCallback, { cookies: withBinding() }), 500);
    expect(lines.some((l) => l.includes('auth.native_failed'))).toBe(true);
  });

  it('a web state keeps the generic handling', async () => {
    await setup({ RL_LOGIN: fakeLimiter(0) as unknown as string });
    const res = await h.call(nativeCallback.replace(NATIVE_STATE_PREFIX, ''), {
      cookies: withBinding(),
    });
    expect(res.status).toBe(429);
    expect(await res.text()).not.toContain('Sign-in unavailable');
  });
});
