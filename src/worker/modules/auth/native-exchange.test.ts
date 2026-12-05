import { afterEach, describe, expect, it } from 'vitest';
import { first, run } from '../../platform/db.ts';
import {
  ANDROID_UA,
  type ExchangeInput,
  exchange,
  exchangeRun,
  nativeRows,
  nativeSignIn,
  resetFlows,
  sessionRows,
} from './native-test-fixtures.ts';
import { resetOidcClientCaches } from './oidc-client.ts';
import { setOidcTrust } from './oidc-trust-test-fixtures.ts';
import { oidcSignIn } from './test-oidc.ts';
import { harness, ISSUER, type Jar, type TestHarness } from './test-support.ts';

const SID = '__Host-wallet_sid';
const NATIVE = '__Host-wallet_native';

let h: TestHarness;
let n = 0;
const person = (groups = ['wallet_users']) => {
  const id = `${++n}-${Math.random().toString(36).slice(2, 8)}`;
  return { sub: `ex-${id}`, email: `ex${id}@example.test`, name: 'Person', groups };
};

async function setup() {
  await resetOidcClientCaches(ISSUER);
  h = await harness({ OIDC_REQUIRE_AMR: '', OIDC_NATIVE_REQUIRE_AMR: 'phr' });
  await setOidcTrust(h.env.DB, true);
  await resetFlows(h);
}
afterEach(() => h.restore());

/** A finished native sign-in whose code is ready to exchange. */
async function ready(user = person(), query: Record<string, string> = {}) {
  const r = await nativeSignIn(h, user, { query });
  expect(r.code).not.toBeNull();
  return r;
}

const setCookie = (res: Response, name: string) =>
  res.headers.getSetCookie().find((l) => l.startsWith(`${name}=`));
const refused = async (res: Response) => {
  expect(res.status).toBe(403);
  expect(setCookie(res, SID)).toBeUndefined();
  expect(await sessionRows(h)).toEqual([]);
};

describe('native exchange: success', () => {
  it('answers 303 to the landing page', async () => {
    await setup();
    const { res } = await exchangeRun(h, await ready());
    expect(res.status).toBe(303);
    expect(res.headers.get('location')).toBe('/');
  });

  it('sends the next the app asked for', async () => {
    await setup();
    const { res } = await exchangeRun(h, await ready(person(), { next: '/passes' }));
    expect(res.headers.get('location')).toBe('/passes');
  });

  it('sets the session cookie __Host-, Secure, HttpOnly, SameSite=Lax, Path=/ and no Domain', async () => {
    await setup();
    const { res } = await exchangeRun(h, await ready());
    const line = setCookie(res, SID) ?? '';
    expect(line).toMatch(/;\s*Secure/i);
    expect(line).toMatch(/;\s*HttpOnly/i);
    expect(line).toMatch(/;\s*SameSite=Lax/i);
    expect(line).toMatch(/;\s*Path=\/(;|$)/i);
    expect(line).not.toMatch(/Domain=/i);
  });

  it('marks the session row client app and keeps the app limits', async () => {
    await setup();
    await exchangeRun(h, await ready());
    const [row] = await sessionRows(h);
    expect(row).toMatchObject({ client: 'app', amr: 'oidc' });
    expect((row?.idle_expires_at ?? 0) - h.clock.now()).toBeLessThanOrEqual(30 * 60_000);
  });

  it('clears the binding cookie', async () => {
    await setup();
    const { res } = await exchangeRun(h, await ready());
    expect(setCookie(res, NATIVE)).toMatch(/Max-Age=0/i);
  });

  it('is not cacheable', async () => {
    await setup();
    const { res } = await exchangeRun(h, await ready());
    expect(res.headers.get('cache-control')).toContain('no-store');
  });

  it('accepts an android code from the android app', async () => {
    await setup();
    const r = await nativeSignIn(h, person(), { platform: 'android' });
    const { res } = await exchangeRun(h, r, { ua: ANDROID_UA });
    expect(res.status).toBe(303);
  });

  it('revokes the session the WebView already held (a switch)', async () => {
    await setup();
    const jar: Jar = new Map();
    await oidcSignIn(h, jar, person());
    const old = jar.get(SID) ?? '';
    expect(old).not.toBe('');
    const { res } = await exchangeRun(h, await ready(), { extraCookies: { [SID]: old } });
    expect(res.status).toBe(303);
    const rows = await sessionRows(h);
    expect(rows.length).toBe(2);
    const live = await first<{ n: number }>(
      h.env.DB,
      'SELECT count(*) AS n FROM sessions WHERE revoked_at IS NULL',
    );
    expect(live?.n).toBe(1);
    expect(setCookie(res, SID)?.split(';')[0]).not.toBe(`${SID}=${old}`);
  });
});

describe('native exchange: the code', () => {
  it('refuses a wrong verifier', async () => {
    await setup();
    const r = await ready();
    const { res } = await exchangeRun(h, r, { verifier: `${r.pkce.verifier.slice(1)}A` });
    await refused(res);
  });

  it('burns the code on a wrong verifier, so the right one then fails too', async () => {
    await setup();
    const r = await ready();
    await exchangeRun(h, r, { verifier: `${r.pkce.verifier.slice(1)}A` });
    expect((await nativeRows(h)).length).toBe(0);
    await refused((await exchangeRun(h, r)).res);
  });

  it('refuses a code used twice and makes one session', async () => {
    await setup();
    const r = await ready();
    expect((await exchangeRun(h, r)).res.status).toBe(303);
    expect((await exchangeRun(h, r)).res.status).toBe(403);
    expect((await sessionRows(h)).length).toBe(1);
  });

  it('refuses a code older than 60 seconds', async () => {
    await setup();
    const r = await ready();
    h.clock.advance(61_000);
    await refused((await exchangeRun(h, r)).res);
  });

  it('accepts a code just inside its 60 seconds', async () => {
    await setup();
    const r = await ready();
    h.clock.advance(59_000);
    expect((await exchangeRun(h, r)).res.status).toBe(303);
  });

  it('refuses a code from the wrong platform', async () => {
    await setup();
    const r = await ready();
    await refused((await exchangeRun(h, r, { ua: ANDROID_UA })).res);
  });

  it('refuses a user agent without the app marker', async () => {
    await setup();
    await refused((await exchangeRun(h, await ready(), { ua: 'Mozilla/5.0 Safari' })).res);
  });

  it('refuses a code that never existed', async () => {
    await setup();
    const r = await ready();
    await refused((await exchangeRun(h, { ...r, code: 'A'.repeat(43) })).res);
  });

  it('refuses two concurrent exchanges of one code with exactly one session', async () => {
    await setup();
    const r = await ready();
    const [a, b] = await Promise.all([exchangeRun(h, r), exchangeRun(h, r)]);
    expect([a.res.status, b.res.status].sort()).toEqual([303, 403]);
    expect((await sessionRows(h)).length).toBe(1);
  });
});

describe('native exchange: the binding cookie', () => {
  it('refuses a request with no binding cookie, and burns the code', async () => {
    await setup();
    const r = await ready();
    const { res } = await exchange(h, { code: r.code ?? '', verifier: r.pkce.verifier });
    await refused(res);
    expect((await nativeRows(h)).length).toBe(0);
  });

  it('refuses a binding cookie that does not hash to bind', async () => {
    await setup();
    const r = await ready();
    await refused((await exchangeRun(h, r, { binding: `${r.pkce.binding.slice(1)}A` })).res);
  });

  it('clears the binding cookie even when it refuses', async () => {
    await setup();
    const r = await ready();
    const { res } = await exchangeRun(h, r, { binding: 'wrong' });
    expect(setCookie(res, NATIVE)).toMatch(/Max-Age=0/i);
  });
});

describe('native exchange: browser signals', () => {
  it.each(['cross-site', 'same-site', 'same-origin', 'navigate'])(
    'refuses Sec-Fetch-Site %s',
    async (site) => {
      await setup();
      await refused((await exchangeRun(h, await ready(), { site })).res);
    },
  );

  it('follows design 8 M1 when Sec-Fetch-Site is absent: a valid binding cookie passes', async () => {
    await setup();
    const { res } = await exchangeRun(h, await ready(), { site: 'absent' });
    expect(res.status).toBe(303);
  });

  it('refuses an absent Sec-Fetch-Site when the binding cookie is missing', async () => {
    await setup();
    const r = await ready();
    const { res } = await exchange(h, {
      code: r.code ?? '',
      verifier: r.pkce.verifier,
      site: 'absent',
    });
    await refused(res);
  });

  it.each(['https://evil.example', ISSUER, 'https://passbook.mobile'])(
    'refuses a non-null Origin (%s)',
    async (origin) => {
      await setup();
      await refused(
        (await exchangeRun(h, await ready(), { origin } as Partial<ExchangeInput>)).res,
      );
    },
  );

  it('accepts the null Origin a WebView form post sends', async () => {
    await setup();
    const { res } = await exchangeRun(h, await ready(), { origin: 'null' });
    expect(res.status).toBe(303);
  });
});

describe('native exchange: the account at exchange time', () => {
  it('refuses a user disabled after the callback', async () => {
    await setup();
    const user = person();
    await oidcSignIn(h, new Map(), user);
    const r = await ready(user);
    await run(h.env.DB, "UPDATE users SET status = 'disabled' WHERE primary_email = ?", [
      user.email,
    ]);
    const { res } = await exchangeRun(h, r);
    expect(res.status).toBe(403);
    const body = await res.text();
    expect(body).not.toContain('Account disabled');
    expect(body).not.toContain('/login');
    expect(body).not.toContain('/auth/oidc/start');
    expect(setCookie(res, SID)).toBeUndefined();
    const live = await first<{ n: number }>(
      h.env.DB,
      'SELECT count(*) AS n FROM sessions WHERE client = ?',
      ['app'],
    );
    expect(live?.n).toBe(0);
  });

  it('renders NO_ACCESS for a person outside every access group, and signs nobody in', async () => {
    await setup();
    const r = await ready(person(['strangers']));
    const { res } = await exchangeRun(h, r);
    expect(res.status).toBe(403);
    const body = await res.text();
    expect(body).not.toContain('/login');
    expect(body).not.toContain('/auth/oidc/start');
    expect(setCookie(res, SID)).toBeUndefined();
    expect(await sessionRows(h)).toEqual([]);
  });
});

describe('native exchange: step-up', () => {
  const heldBy = async (who: ReturnType<typeof person>) => {
    const jar: Jar = new Map();
    await oidcSignIn(h, jar, who);
    return jar.get(SID) ?? '';
  };
  const live = async () =>
    (
      await first<{ n: number }>(
        h.env.DB,
        'SELECT count(*) AS n FROM sessions WHERE revoked_at IS NULL',
      )
    )?.n;

  it('the same person gets a fresh session and the old one is revoked', async () => {
    await setup();
    const me = person();
    const old = await heldBy(me);
    const { res } = await exchangeRun(h, await ready(me, { step_up: '1' }), {
      extraCookies: { [SID]: old },
    });
    expect(res.status).toBe(303);
    expect(setCookie(res, SID)).toBeDefined();
    expect(await sessionRows(h)).toHaveLength(2);
    expect(await live()).toBe(1);
  });

  it('another person is refused and the held session survives', async () => {
    await setup();
    const old = await heldBy(person());
    const { res } = await exchangeRun(h, await ready(person(), { step_up: '1' }), {
      extraCookies: { [SID]: old },
    });
    expect(res.status).toBe(403);
    expect(await res.text()).toContain('Different account');
    expect(setCookie(res, SID)).toBeUndefined();
    expect(await sessionRows(h)).toHaveLength(1);
    expect(await live()).toBe(1);
  });

  it('a sign-in without step_up may switch people', async () => {
    await setup();
    const old = await heldBy(person());
    const { res } = await exchangeRun(h, await ready(person()), { extraCookies: { [SID]: old } });
    expect(res.status).toBe(303);
    expect(await live()).toBe(1);
  });
});
