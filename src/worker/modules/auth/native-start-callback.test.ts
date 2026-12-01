import { afterEach, describe, expect, it } from 'vitest';
import { all, first } from '../../platform/db.ts';
import { OIDC_COOKIE } from './cookies.ts';
import {
  exchangeRun,
  nativeRows,
  nativeSignIn,
  newPkce,
  resetFlows,
  sessionRows,
  setCookies,
  startQuery,
} from './native-test-fixtures.ts';
import { resetOidcClientCaches } from './oidc-client.ts';
import { setOidcTrust } from './oidc-trust-test-fixtures.ts';
import {
  absorb,
  fakeLimiter,
  harness,
  ISSUER,
  type Jar,
  type TestHarness,
} from './test-support.ts';

let h: TestHarness;
let n = 0;
const person = (amr?: string[], extra: Record<string, unknown> = {}) => {
  const id = `${++n}-${Math.random().toString(36).slice(2, 8)}`;
  return {
    sub: `nat-${id}`,
    email: `nat${id}@example.test`,
    name: 'Person',
    groups: ['wallet_users'],
    ...(amr ? { amr } : {}),
    ...extra,
  };
};

async function setup(overrides: Record<string, string> = {}, trust = true) {
  await resetOidcClientCaches(ISSUER);
  h = await harness({ OIDC_REQUIRE_AMR: '', OIDC_NATIVE_REQUIRE_AMR: 'phr', ...overrides });
  await setOidcTrust(h.env.DB, trust);
  await resetFlows(h);
}
afterEach(() => h.restore());

const flowCount = async () => (await nativeRows(h)).length;
const webFlowCount = async () =>
  (await first<{ n: number }>(h.env.DB, 'SELECT count(*) AS n FROM oidc_flows'))?.n;

describe('native start', () => {
  const valid = async () => newPkce();

  it.each([
    ['a challenge that is too short', { challenge: 'abc' }],
    ['a challenge with characters outside base64url', { challenge: `${'a'.repeat(42)}+` }],
    ['a state that is too short', { state: 'short' }],
    ['a platform that is neither ios nor android', { platform: 'windows' }],
    ['a bind hash of the wrong length', { bind: 'abc' }],
    ['a bind hash with a padding character', { bind: `${'a'.repeat(42)}=` }],
  ])('refuses %s with 400 and stores nothing', async (_name, bad) => {
    await setup();
    const p = await valid();
    const q = new URLSearchParams({
      challenge: p.challenge,
      state: p.state,
      platform: 'ios',
      bind: p.bind,
      ...bad,
    });
    const res = await h.call(`/auth/native/start?${q}`);
    expect(res.status).toBe(400);
    expect(await flowCount()).toBe(0);
    expect(await webFlowCount()).toBe(0);
  });

  it('refuses a request with no bind hash', async () => {
    await setup();
    const p = await valid();
    const q = new URLSearchParams({ challenge: p.challenge, state: p.state, platform: 'ios' });
    expect((await h.call(`/auth/native/start?${q}`)).status).toBe(400);
    expect(await flowCount()).toBe(0);
  });

  it.each([
    ['keeps a same-origin path', '/scan/pair?x=1', '/scan/pair?x=1'],
    ['drops a protocol-relative url', '//evil.example/x', null],
    ['drops an absolute url', 'https://evil.example/x', null],
    ['drops /auth/oidc/start', '/auth/oidc/start?next=/admin', null],
    ['drops /auth/native/return', '/auth/native/return', null],
    ['drops /auth itself', '/auth', null],
  ])('%s as next', async (_name, next, stored) => {
    await setup();
    const p = await valid();
    const res = await h.call(`/auth/native/start?${startQuery(p, { next })}`);
    expect(res.status).toBe(302);
    expect((await nativeRows(h))[0]?.next).toBe(stored);
  });

  it('stores the app state, platform and a flow that is not yet finished', async () => {
    await setup();
    const p = await valid();
    await h.call(`/auth/native/start?${startQuery(p, {}, 'android')}`);
    const [row] = await nativeRows(h);
    expect(row).toMatchObject({ state: p.state, platform: 'android', code_hash: null });
  });

  it('forces prompt=login and max_age=0 whatever the query says', async () => {
    await setup();
    const p = await valid();
    const res = await h.call(
      `/auth/native/start?${startQuery(p, { prompt: 'login', max_age: '86400' })}`,
    );
    const to = new URL(res.headers.get('location') ?? '');
    expect(to.origin).toBe(ISSUER);
    expect(to.searchParams.get('prompt')).toBe('login');
    expect(to.searchParams.get('max_age')).toBe('0');
  });

  it('refuses a prompt other than login', async () => {
    await setup();
    const res = await h.call(`/auth/native/start?${startQuery(await valid(), { prompt: 'none' })}`);
    expect(res.status).toBe(400);
    expect(await flowCount()).toBe(0);
  });

  it('forces them without a step_up parameter too', async () => {
    await setup();
    const res = await h.call(`/auth/native/start?${startQuery(await valid())}`);
    const to = new URL(res.headers.get('location') ?? '');
    expect([to.searchParams.get('prompt'), to.searchParams.get('max_age')]).toEqual(['login', '0']);
  });

  it('answers 503 when both amr variables are empty, and stores nothing', async () => {
    await setup({ OIDC_NATIVE_REQUIRE_AMR: '', OIDC_REQUIRE_AMR: '' });
    const res = await h.call(`/auth/native/start?${startQuery(await valid())}`);
    expect(res.status).toBe(503);
    expect(await flowCount()).toBe(0);
    expect(await webFlowCount()).toBe(0);
  });

  it('starts when only OIDC_REQUIRE_AMR is set (the fallback)', async () => {
    await setup({ OIDC_NATIVE_REQUIRE_AMR: '', OIDC_REQUIRE_AMR: 'phr' });
    const res = await h.call(`/auth/native/start?${startQuery(await valid())}`);
    expect(res.status).toBe(302);
  });

  it('counts the attempt under its own rate-limit key', async () => {
    const limiter = fakeLimiter(1000);
    await setup({ RL_LOGIN: limiter as unknown as string });
    await h.call(`/auth/native/start?${startQuery(await valid())}`);
    const keys = [...limiter.calls.keys()];
    expect(keys.length).toBe(1);
    expect(keys[0]?.startsWith('native:')).toBe(true);
  });

  it('answers 429 once the limit is spent', async () => {
    await setup({ RL_LOGIN: fakeLimiter(0) as unknown as string });
    const res = await h.call(`/auth/native/start?${startQuery(await valid())}`);
    expect(res.status).toBe(429);
    expect(await flowCount()).toBe(0);
  });
});

describe('native callback', () => {
  /** Cookies a response sets, other than clearing the provider-round-trip cookie. */
  const forbidden = (res: Response) => setCookies(res).filter((name) => name !== OIDC_COOKIE);

  it('sets no session or proof cookie, creates no session, and mints a code', async () => {
    await setup();
    const run = await nativeSignIn(h, person());
    expect(run.cb?.status).toBe(302);
    expect(forbidden(run.cb as Response)).toEqual([]);
    expect(run.code).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(await sessionRows(h)).toEqual([]);
  });

  it('redirects to /auth/native/return on the PUBLIC_BASE_URL host with the app state', async () => {
    await setup();
    const run = await nativeSignIn(h, person());
    const to = new URL(run.cb?.headers.get('location') ?? '');
    expect(to.origin).toBe(new URL(h.env.PUBLIC_BASE_URL).origin);
    expect(to.pathname).toBe('/auth/native/return');
    expect(to.searchParams.get('state')).toBe(run.pkce.state);
    expect(run.cb?.headers.get('cache-control')).toContain('no-store');
  });

  it('keeps the code only as a hash', async () => {
    await setup();
    const run = await nativeSignIn(h, person());
    const [row] = await nativeRows(h);
    expect(row?.code_hash).toMatch(/^[0-9a-f]{64}$/);
    expect(row?.code_hash).not.toBe(run.code);
  });

  it('does not enforce freshness a second way: a fresh provider login passes without step_up', async () => {
    await setup();
    const run = await nativeSignIn(h, person());
    expect(run.code).not.toBeNull();
  });

  it('refuses a provider answer older than the flow even without step_up, minting nothing', async () => {
    await setup();
    const user = person();
    h.oidc.addUser(user);
    const p = await newPkce();
    const jar: Jar = new Map();
    const start = await h.call(`/auth/native/start?${startQuery(p)}`, { cookies: jar });
    h.clock.advance(-10 * 60_000);
    const { authorize } = await import('./native-test-fixtures.ts');
    const cb = await authorize(h, start.headers.get('location') ?? '', user);
    const res = await h.call(cb, { cookies: jar });
    expect(res.status).toBe(403);
    expect(forbidden(res)).toEqual([]);
    expect((await nativeRows(h))[0]?.code_hash).toBeNull();
    expect(await sessionRows(h)).toEqual([]);
  });

  it('refuses an emailed login code (amr otp) after one retry, with no cookie and no code', async () => {
    await setup();
    const user = person(['otp']);
    const first_ = await nativeSignIn(h, user);
    expect(first_.cb?.status).toBe(302);
    expect(new URL(first_.cb?.headers.get('location') ?? '').origin).toBe(ISSUER);
    expect(first_.code).toBeNull();
    const { authorize } = await import('./native-test-fixtures.ts');
    absorb(first_.jar, first_.cb as Response);
    const again = await authorize(h, first_.cb?.headers.get('location') ?? '', user);
    const res = await h.call(again, { cookies: first_.jar });
    expect(res.status).toBe(403);
    expect(await res.text()).toContain('Go back to the app');
    expect(forbidden(res)).toEqual([]);
    expect((await nativeRows(h))[0]?.code_hash).toBeNull();
    expect(await sessionRows(h)).toEqual([]);
  });

  it('sets no cookie on the retry redirect except the provider-round-trip cookie', async () => {
    await setup();
    const run = await nativeSignIn(h, person(['otp']));
    expect(setCookies(run.cb as Response)).toEqual([OIDC_COOKIE]);
  });

  it('keeps the native flow through the amr retry and then mints the code for the same flow', async () => {
    await setup();
    const user = person(['otp']);
    const run = await nativeSignIn(h, user);
    const retry = new URL(run.cb?.headers.get('location') ?? '');
    expect(retry.searchParams.get('prompt')).toBe('login');
    expect(retry.searchParams.get('max_age')).toBe('0');
    const [flow] = await nativeRows(h);
    const carried = await all<{ native_id: string | null }>(
      h.env.DB,
      'SELECT native_id FROM oidc_flows ORDER BY rowid',
    );
    expect(carried.map((r) => r.native_id)).toEqual([flow?.id]);
    h.oidc.addUser({ ...user, amr: ['phr'] });
    absorb(run.jar, run.cb as Response);
    const { authorize, codeFrom } = await import('./native-test-fixtures.ts');
    const second = await h.call(await authorize(h, retry.toString(), user), { cookies: run.jar });
    const done = codeFrom(second);
    expect(done.url?.pathname).toBe('/auth/native/return');
    expect(done.state).toBe(run.pkce.state);
    expect(setCookies(second)).toEqual([]);
    expect(await sessionRows(h)).toEqual([]);
  });

  it('refuses a native sign-in at the callback when the amr requirement was switched off meanwhile', async () => {
    await setup();
    const user = person();
    h.oidc.addUser(user);
    const p = await newPkce();
    const jar: Jar = new Map();
    const start = await h.call(`/auth/native/start?${startQuery(p)}`, { cookies: jar });
    h.env.OIDC_NATIVE_REQUIRE_AMR = '';
    const { authorize } = await import('./native-test-fixtures.ts');
    const res = await h.call(await authorize(h, start.headers.get('location') ?? '', user), {
      cookies: jar,
    });
    expect(res.status).toBe(503);
    expect((await nativeRows(h))[0]?.code_hash).toBeNull();
  });

  it('does not touch the web requirement: a web sign-in with OIDC_REQUIRE_AMR empty accepts otp', async () => {
    await setup();
    const user = person(['otp']);
    h.oidc.addUser(user);
    const jar: Jar = new Map();
    const start = await h.call('/auth/oidc/start', { cookies: jar });
    absorb(jar, start);
    const { authorize } = await import('./native-test-fixtures.ts');
    const res = await h.call(await authorize(h, start.headers.get('location') ?? '', user), {
      cookies: jar,
    });
    expect(res.status).toBe(302);
    expect(res.headers.get('location')).toBe('/');
    expect((await sessionRows(h))[0]?.client).toBe('web');
  });
});

describe('native email proof', () => {
  it('refuses an account that needs an email proof before any mail is sent', async () => {
    await setup({}, false);
    const run = await nativeSignIn(h, person());
    expect(run.code).not.toBeNull();
    const { res } = await exchangeRun(h, run);
    expect(res.status).toBe(403);
    expect(await res.text()).toContain('Link');
    expect(h.mail).toEqual([]);
    expect(await sessionRows(h)).toEqual([]);
    const links = await first<{ n: number }>(h.env.DB, 'SELECT count(*) AS n FROM magic_links');
    expect(links?.n).toBe(0);
  });
});

describe('web and native flows stay apart', () => {
  it('does not let a web flow finish as native when its callback is swapped into a native browser jar', async () => {
    await setup();
    const user = person();
    h.oidc.addUser(user);
    const { authorize } = await import('./native-test-fixtures.ts');
    const nativeJar: Jar = new Map();
    await h.call(`/auth/native/start?${startQuery(await newPkce())}`, { cookies: nativeJar });
    const webJar: Jar = new Map();
    const web = await h.call('/auth/oidc/start', { cookies: webJar });
    const cb = await authorize(h, web.headers.get('location') ?? '', user);
    // The web flow's state arrives with the native flow's binding cookie.
    const res = await h.call(cb, { cookies: nativeJar });
    expect(res.status).toBe(400);
    expect(setCookies(res)).toEqual([]);
    expect(await sessionRows(h)).toEqual([]);
  });

  it('does not let a native flow finish as web when its callback arrives with a web binding cookie', async () => {
    await setup();
    const user = person();
    h.oidc.addUser(user);
    const { authorize } = await import('./native-test-fixtures.ts');
    const nativeJar: Jar = new Map();
    const start = await h.call(`/auth/native/start?${startQuery(await newPkce())}`, {
      cookies: nativeJar,
    });
    const webJar: Jar = new Map();
    await h.call('/auth/oidc/start', { cookies: webJar });
    const res = await h.call(await authorize(h, start.headers.get('location') ?? '', user), {
      cookies: webJar,
    });
    expect(res.status).toBe(403);
    expect(await res.text()).not.toContain('/login');
    expect(setCookies(res)).toEqual([]);
    expect(await sessionRows(h)).toEqual([]);
    expect((await nativeRows(h))[0]?.code_hash).toBeNull();
  });

  it('refuses with a generic page, minting nothing, when a flow names a native flow that is gone', async () => {
    await setup();
    const user = person();
    h.oidc.addUser(user);
    const { authorize } = await import('./native-test-fixtures.ts');
    const jar: Jar = new Map();
    const start = await h.call(`/auth/native/start?${startQuery(await newPkce())}`, {
      cookies: jar,
    });
    await h.env.DB.prepare('DELETE FROM auth_native_flows').run();
    const res = await h.call(await authorize(h, start.headers.get('location') ?? '', user), {
      cookies: jar,
    });
    expect(res.status).toBe(403);
    expect(setCookies(res)).toEqual([]);
    expect(await sessionRows(h)).toEqual([]);
  });

  it('does not make a native flow of a web sign-in: the web flow row has no native_id and signs in as web', async () => {
    await setup();
    const user = person();
    h.oidc.addUser(user);
    const { authorize } = await import('./native-test-fixtures.ts');
    const jar: Jar = new Map();
    const start = await h.call('/auth/oidc/start', { cookies: jar });
    absorb(jar, start);
    const row = await first<{ native_id: string | null }>(
      h.env.DB,
      'SELECT native_id FROM oidc_flows',
    );
    expect(row?.native_id).toBeNull();
    const res = await h.call(await authorize(h, start.headers.get('location') ?? '', user), {
      cookies: jar,
    });
    expect(res.status).toBe(302);
    expect(await nativeRows(h)).toEqual([]);
  });
});
