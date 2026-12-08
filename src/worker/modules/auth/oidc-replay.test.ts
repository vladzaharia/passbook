import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { all, first } from '../../platform/db.ts';
import { resetOidcClientCaches } from './oidc-client.ts';
import { isPreviewFetch } from './oidc-replay.ts';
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
const BINDING = '__Host-wallet_oidc';
const SID = '__Host-wallet_sid';
const sessionIds = async (email: string) =>
  (
    await all<{ id_hash: string }>(
      h.env.DB,
      'SELECT s.id_hash FROM sessions s JOIN users u ON u.id = s.user_id WHERE u.primary_email = ? ORDER BY s.id_hash',
      [email],
    )
  ).map((r) => r.id_hash);
const sessionTotal = async () =>
  (await first<{ n: number }>(h.env.DB, 'SELECT COUNT(*) AS n FROM sessions'))?.n ?? 0;
const cbPath = (cb: URL) => `${cb.pathname}${cb.search}`;

/** Start and authorize, stopping before the callback. */
async function reachCallback(jar: Jar, user: ReturnType<typeof person>) {
  h.oidc.addUser(user);
  const start = await h.call('/auth/oidc/start', { cookies: jar });
  const loc = new URL(start.headers.get('location') ?? '');
  loc.searchParams.set('login_hint', user.sub);
  const authz = await h.oidc.handle(new Request(loc.toString().replace(ISSUER, 'http://mock')));
  return cbPath(new URL(authz.headers.get('location') ?? ''));
}

beforeEach(async () => {
  await resetOidcClientCaches(ISSUER);
  h = await harness();
  await setOidcTrust(h.env.DB, true);
});
afterEach(async () => {
  h.restore();
  await setOidcTrust(h.env.DB, null);
});

describe('preview agents', () => {
  const ua = (s: string) => ({ get: (k: string) => (k === 'user-agent' ? s : undefined) });
  const isPreview = (s: string) =>
    isPreviewFetch({ req: { header: (k: string) => ua(s).get(k.toLowerCase()) } } as never);

  it('names the prod preview fetcher and nothing a person browses with', () => {
    expect(
      isPreview(
        'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_11_1) AppleWebKit/601.2.4 (KHTML, like Gecko) Version/9.0.1 Safari/601.2.4 facebookexternalhit/1.1 Facebot Twitterbot/1.0',
      ),
    ).toBe(true);
    for (const s of [
      'Mozilla/5.0 (Linux; Android 12; CUBOT X30) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Mobile Safari/537.36',
      'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/27.0 Safari/605.1.15',
      'Mozilla/5.0 (iPhone; CPU iPhone OS 18_7 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/27.3 Mobile/15E148 Safari/604.1',
      'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
      'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Mobile Safari/537.36',
    ])
      expect(isPreview(s)).toBe(false);
  });
});

describe('oidc callback replay', () => {
  it('sends a replay with no binding cookie from a signed-in browser to the landing, minting nothing', async () => {
    const jar: Jar = new Map();
    const user = person();
    const { res, callback } = await oidcSignIn(h, jar, user);
    expect(res.status).toBe(302);
    const landing = res.headers.get('location');
    const before = await sessionIds(user.email);
    expect(before).toHaveLength(1);
    expect(jar.has(BINDING)).toBe(false);
    const again = await h.call(cbPath(callback), { cookies: jar });
    expect(again.status).toBe(302);
    expect(again.headers.get('location')).toBe(landing);
    expect(again.headers.getSetCookie().some((l) => l.startsWith(`${SID}=`))).toBe(false);
    expect(await sessionIds(user.email)).toEqual(before);
  });

  it('shows the cancelled page to a replay with no binding and no session, minting nothing', async () => {
    const jar: Jar = new Map();
    const user = person();
    const { callback } = await oidcSignIn(h, jar, user);
    const before = await sessionTotal();
    const again = await h.call(cbPath(callback));
    expect(again.status).toBe(400);
    expect(again.headers.get('location')).toBeNull();
    expect(await again.text()).toContain('Sign-in failed');
    expect(await sessionTotal()).toBe(before);
  });

  it('keeps the expired page when the binding is present but the flow is gone, even with a session', async () => {
    const jar: Jar = new Map();
    const user = person();
    const { callback } = await oidcSignIn(h, jar, user);
    const before = await sessionIds(user.email);
    jar.set(BINDING, 'x'.repeat(43));
    const again = await h.call(cbPath(callback), { cookies: jar });
    expect(again.status).toBe(400);
    expect(again.headers.get('location')).toBeNull();
    expect(await again.text()).toContain('Sign-in expired');
    expect(await sessionIds(user.email)).toEqual(before);
    const anon = await h.call(cbPath(callback), {
      cookies: new Map([[BINDING, 'x'.repeat(43)]]),
    });
    expect(anon.status).toBe(400);
    expect(await anon.text()).toContain('Sign-in expired');
  });

  it("sends another person's code and state with a victim's session to the landing, minting nothing", async () => {
    const victimJar: Jar = new Map();
    const victim = person();
    const signedIn = await oidcSignIn(h, victimJar, victim);
    const landing = signedIn.res.headers.get('location');
    const victimSessions = await sessionIds(victim.email);
    const attacker = person();
    const path = await reachCallback(new Map(), attacker);
    const total = await sessionTotal();
    const res = await h.call(path, { cookies: new Map([[SID, victimJar.get(SID) ?? '']]) });
    expect(res.status).toBe(302);
    expect(res.headers.get('location')).toBe(landing);
    expect(res.headers.getSetCookie().some((l) => l.startsWith(`${SID}=`))).toBe(false);
    expect(await sessionTotal()).toBe(total);
    expect(await sessionIds(victim.email)).toEqual(victimSessions);
    expect(await sessionIds(attacker.email)).toEqual([]);
  });

  it('does not spend the flow on a link-preview fetch', async () => {
    const jar: Jar = new Map();
    const user = person();
    const path = await reachCallback(jar, user);
    const bot = await h.call(path, {
      headers: { 'user-agent': 'facebookexternalhit/1.1 Facebot Twitterbot/1.0' },
    });
    expect(bot.status).toBe(204);
    const prefetch = await h.call(path, { headers: { 'sec-purpose': 'prefetch' } });
    expect(prefetch.status).toBe(204);
    expect(await sessionIds(user.email)).toEqual([]);
    const real = await h.call(path, { cookies: jar });
    expect(real.status).toBe(302);
    expect(await sessionIds(user.email)).toHaveLength(1);
  });
});
