import { afterEach, describe, expect, it, vi } from 'vitest';
import { all } from '../../platform/db.ts';
import { OIDC_COOKIE } from './cookies.ts';
import { safeNativeNext } from './native-service.ts';
import {
  authorize,
  exchange,
  exchangeRun,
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
    sub: `hd-${id}`,
    email: `hd${id}@example.test`,
    name: 'Person',
    groups: ['wallet_users'],
    ...(amr ? { amr } : {}),
    ...extra,
  };
};

async function setup(overrides: Record<string, string> = {}) {
  await resetOidcClientCaches(ISSUER);
  h = await harness({ OIDC_REQUIRE_AMR: '', OIDC_NATIVE_REQUIRE_AMR: 'phr', ...overrides });
  await setOidcTrust(h.env.DB, true);
  await resetFlows(h);
}
afterEach(() => {
  h.restore();
  vi.restoreAllMocks();
});

async function started(user: ReturnType<typeof person>) {
  h.oidc.addUser(user);
  const jar: Jar = new Map();
  const start = await h.call(`/auth/native/start?${startQuery(await newPkce())}`, { cookies: jar });
  return { jar, location: start.headers.get('location') ?? '' };
}

async function expectNativeRefusal(res: Response, status: number) {
  expect(res.status).toBe(status);
  const body = await res.text();
  expect(body).not.toContain('/auth/oidc/start');
  expect(body).not.toContain('/login');
  expect(setCookies(res).filter((name) => name !== OIDC_COOKIE)).toEqual([]);
  expect(await sessionRows(h)).toEqual([]);
}

describe('native callback failures never offer a web sign-in', () => {
  it('cancelled at the provider', async () => {
    await setup();
    const user = person();
    const { jar, location } = await started(user);
    const cb = new URL(await authorize(h, location, user), 'https://x.test');
    cb.searchParams.delete('code');
    cb.searchParams.set('error', 'access_denied');
    await expectNativeRefusal(await h.call(`${cb.pathname}${cb.search}`, { cookies: jar }), 403);
  });

  it('a code the provider refuses', async () => {
    await setup();
    const user = person();
    const { jar, location } = await started(user);
    const cb = new URL(await authorize(h, location, user), 'https://x.test');
    cb.searchParams.set('code', 'code-unknown');
    await expectNativeRefusal(await h.call(`${cb.pathname}${cb.search}`, { cookies: jar }), 403);
  });

  it('a provider that cannot be reached', async () => {
    await setup();
    const user = person();
    const { jar, location } = await started(user);
    const path = await authorize(h, location, user);
    const real = globalThis.fetch;
    vi.spyOn(globalThis, 'fetch').mockImplementation((input, init) => {
      if (new Request(input, init).url.includes('/token')) throw new Error('down');
      return real(input, init);
    });
    await expectNativeRefusal(await h.call(path, { cookies: jar }), 503);
  });

  it('an emailed login code after the retry', async () => {
    await setup();
    const user = person(['otp']);
    const first = await nativeSignIn(h, user);
    absorb(first.jar, first.cb as Response);
    const again = await authorize(h, first.cb?.headers.get('location') ?? '', user);
    await expectNativeRefusal(await h.call(again, { cookies: first.jar }), 403);
  });

  it('a provider answer older than the flow', async () => {
    await setup();
    const user = person();
    const { jar, location } = await started(user);
    h.clock.advance(-10 * 60_000);
    await expectNativeRefusal(
      await h.call(await authorize(h, location, user), { cookies: jar }),
      403,
    );
  });
});

describe('safeNativeNext', () => {
  it.each([
    '/auth/oidc/start',
    '/AUTH/x',
    '/%61uth/oidc/start',
    '/%41uth/oidc/start',
    '/a%75th',
    '/%2561uth/oidc/start',
    '/%252561uth/x',
    '/%5cauth',
    '/x%5c..',
    '/%2e%2e/auth',
    '/x/%2E%2E/auth/x',
    '/x/./y',
    '/a//b',
    '/a%2f%2fb',
    '/%zz',
    '/x\\y',
  ])('refuses %s', (next) => {
    expect(safeNativeNext(next)).toBeNull();
  });

  it.each(['/passes', '/admin/o/abc?x=1', '/authors'])('keeps %s', (next) => {
    expect(safeNativeNext(next)).toBe(next);
  });
});

describe('native exchange: hardening', () => {
  it('counts under its own rate-limit key and answers 429 once spent', async () => {
    const limiter = fakeLimiter(0);
    await setup({ RL_LOGIN: limiter as unknown as string });
    const { res } = await exchange(h, { code: 'A'.repeat(43), verifier: 'B'.repeat(43) });
    expect(res.status).toBe(429);
    expect([...limiter.calls.keys()].every((k) => k.startsWith('native-exchange:'))).toBe(true);
    expect(limiter.calls.size).toBe(1);
  });

  it.each(['short', `${'a'.repeat(42)}=`, `${'a'.repeat(42)}+`, 'a'.repeat(44)])(
    'refuses a binding cookie of the wrong shape (%s) and burns the code',
    async (binding) => {
      await setup();
      const r = await nativeSignIn(h, person());
      const { res } = await exchangeRun(h, r, { binding });
      expect(res.status).toBe(403);
      expect(await sessionRows(h)).toEqual([]);
      expect((await exchangeRun(h, r)).res.status).toBe(403);
    },
  );

  it('records the app client in the sign-in audit entry', async () => {
    await setup();
    const { res } = await exchangeRun(h, await nativeSignIn(h, person()));
    expect(res.status).toBe(303);
    const rows = await all<{ detail: string }>(
      h.env.DB,
      "SELECT detail FROM audit_log WHERE action = 'auth.sign_in'",
    );
    expect(JSON.parse(rows[0]?.detail ?? '{}')).toMatchObject({ client: 'app' });
  });

  it('logs auth.native_site_absent with the platform only when Sec-Fetch-Site is absent', async () => {
    await setup();
    const lines: unknown[][] = [];
    vi.spyOn(console, 'info').mockImplementation((...a: unknown[]) => {
      lines.push(a);
    });
    const r = await nativeSignIn(h, person());
    const before = lines.length;
    await exchangeRun(h, r, { site: 'absent' });
    const out = lines
      .slice(before)
      .map((a) => a.map(String).join(' '))
      .join('\n');
    expect(out).toContain('auth.native_site_absent');
    expect(out).toContain('ios');
    expect(out).not.toContain(r.code ?? 'unreachable');
    expect(out).not.toContain(r.pkce.binding);
  });
});
