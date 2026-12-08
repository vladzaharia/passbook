import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { first } from '../../platform/db.ts';
import { resetOidcClientCaches } from './oidc-client.ts';
import { setOidcTrust } from './oidc-trust-test-fixtures.ts';
import { oidcSignIn } from './test-oidc.ts';
import { harness, ISSUER, type Jar, type TestHarness } from './test-support.ts';

let h: TestHarness;
let n = 0;
const person = () => {
  const id = `${++n}-${Math.random().toString(36).slice(2, 8)}`;
  return {
    sub: `sub-${id}`,
    email: `p${id}@example.test`,
    name: 'Person',
    groups: ['wallet_users'],
  };
};
const sessions = async () =>
  (await first<{ n: number }>(h.env.DB, 'SELECT COUNT(*) AS n FROM sessions'))?.n ?? 0;

beforeEach(async () => {
  await resetOidcClientCaches(ISSUER);
  h = await harness();
  await setOidcTrust(h.env.DB, true);
});
afterEach(async () => {
  h.restore();
  await setOidcTrust(h.env.DB, null);
});

describe('oidc callback replay', () => {
  it('sends a replay from a signed-in browser to the default landing, minting nothing', async () => {
    const jar: Jar = new Map();
    const { res, callback } = await oidcSignIn(h, jar, person());
    expect(res.status).toBe(302);
    const landing = res.headers.get('location');
    const before = await sessions();
    const sid = jar.get('__Host-wallet_sid');
    const again = await h.call(`${callback.pathname}${callback.search}`, { cookies: jar });
    expect(again.status).toBe(302);
    expect(again.headers.get('location')).toBe(landing);
    expect(again.headers.getSetCookie().some((l) => l.startsWith('__Host-wallet_sid='))).toBe(
      false,
    );
    expect(jar.get('__Host-wallet_sid')).toBe(sid);
    expect(await sessions()).toBe(before);
  });

  it('keeps the expired page for a replay with no session, and creates no row', async () => {
    const jar: Jar = new Map();
    const { callback } = await oidcSignIn(h, jar, person());
    const before = await sessions();
    const again = await h.call(`${callback.pathname}${callback.search}`);
    expect(again.status).toBe(400);
    expect(again.headers.get('location')).toBeNull();
    const withBinding = await h.call(`${callback.pathname}${callback.search}`, {
      cookies: new Map([['__Host-wallet_oidc', 'x'.repeat(43)]]),
    });
    expect(withBinding.status).toBe(400);
    expect(await sessions()).toBe(before);
  });

  it('does not spend the flow on a link-preview fetch', async () => {
    const jar: Jar = new Map();
    const before = await sessions();
    const user = person();
    h.oidc.addUser(user);
    const start = await h.call('/auth/oidc/start', { cookies: jar });
    const loc = new URL(start.headers.get('location') ?? '');
    loc.searchParams.set('login_hint', user.sub);
    const authz = await h.oidc.handle(new Request(loc.toString().replace(ISSUER, 'http://mock')));
    const cb = new URL(authz.headers.get('location') ?? '');
    const path = `${cb.pathname}${cb.search}`;
    const bot = await h.call(path, {
      headers: { 'user-agent': 'facebookexternalhit/1.1 Facebot Twitterbot/1.0' },
    });
    expect(bot.status).toBe(204);
    const prefetch = await h.call(path, { headers: { 'sec-purpose': 'prefetch' } });
    expect(prefetch.status).toBe(204);
    expect(await sessions()).toBe(before);
    const real = await h.call(path, { cookies: jar });
    expect(real.status).toBe(302);
    expect(jar.has('__Host-wallet_sid')).toBe(true);
  });
});
