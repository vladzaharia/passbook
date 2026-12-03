import { afterEach, describe, expect, it } from 'vitest';
import { all } from '../../platform/db.ts';
import { resetOidcClientCaches } from './oidc-client.ts';
import { setOidcTrust } from './oidc-trust-test-fixtures.ts';
import { stepUpAttemptOf } from './step-up-attempt.ts';
import { stepUpNotFreshPage, stepUpWrongAccountPage } from './step-up-pages.ts';
import { oidcSignIn } from './test-oidc.ts';
import { absorb, harness, ISSUER, type Jar, type TestHarness } from './test-support.ts';

const ATTEMPT = 'AAAAAAAAAAAAAAAAAAAAAA';
const DONE = `/auth/step-up/done?a=${ATTEMPT}`;
const START = (next: string) =>
  `/auth/oidc/start?prompt=login&max_age=0&next=${encodeURIComponent(next)}`;

let h: TestHarness;
let n = 0;
const person = () => {
  const id = `${++n}-${Math.random().toString(36).slice(2, 8)}`;
  return {
    sub: `sd-${id}`,
    email: `sd${id}@example.test`,
    name: 'Person',
    groups: ['wallet_users'],
  };
};

async function setup() {
  await resetOidcClientCaches(ISSUER);
  h = await harness();
  await setOidcTrust(h.env.DB, true);
}
afterEach(() => h.restore());

const posts = (html: string) => html.match(/postMessage\(/g)?.length ?? 0;
const nonceOf = (html: string) => /<script nonce="([^"]+)">/.exec(html)?.[1];

describe('the step-up done page', () => {
  it('posts one done message with the attempt, then closes, with a visible fallback', async () => {
    await setup();
    const res = await h.call(DONE);
    expect(res.status).toBe(200);
    const html = await res.text();
    expect(posts(html)).toBe(1);
    expect(html).toContain(`{"type":"step-up","a":"${ATTEMPT}","outcome":"done"}`);
    expect(html).toContain('"passbook:step-up"');
    expect(html).toContain('window.close()');
    expect(html).toContain('window.opener=null');
    expect(html).toContain('You can close this window.');
    expect(html).toContain('href="/"');
  });

  it('carries the nonce CSP, no-store and no-referrer', async () => {
    await setup();
    const res = await h.call(DONE);
    const html = await res.text();
    const nonce = nonceOf(html);
    expect(nonce).toBeTruthy();
    expect(res.headers.get('content-security-policy')).toContain(`'nonce-${nonce}'`);
    expect(res.headers.get('cache-control')).toBe('no-store');
    expect(res.headers.get('referrer-policy')).toBe('no-referrer');
  });

  it.each([
    ['no attempt', '/auth/step-up/done'],
    ['a short attempt', '/auth/step-up/done?a=abc'],
    ['an extra parameter', `${DONE}&x=1`],
    ['a tag in the attempt', '/auth/step-up/done?a=%3Cscript%3Ealert(1)%3C/script%3E'],
  ])('shows a plain page and posts nothing for %s', async (_name, path) => {
    await setup();
    const res = await h.call(path);
    expect(res.status).toBe(400);
    const html = await res.text();
    expect(posts(html)).toBe(0);
    expect(html).not.toContain('BroadcastChannel');
    expect(html).not.toContain('alert(1)');
    expect(html).not.toContain('<script>alert');
    expect(html).toContain('Nothing to confirm');
  });
});

describe('next and the done page', () => {
  it('reads the attempt only from the exact done path', () => {
    expect(stepUpAttemptOf(DONE)).toBe(ATTEMPT);
    expect(stepUpAttemptOf(`${DONE}&x=1`)).toBeNull();
    expect(stepUpAttemptOf(`${DONE}#f`)).toBeNull();
    expect(stepUpAttemptOf('/auth/step-up/done?a=bad')).toBeNull();
    expect(stepUpAttemptOf('/admin')).toBeNull();
    expect(stepUpAttemptOf(null)).toBeNull();
  });

  it.each([
    ['a bad attempt', '/auth/step-up/done?a=bad'],
    ['an extra parameter', `${DONE}&next=/admin`],
    ['another case', `/AUTH/step-up/done?a=bad`],
    ['a fragment', `${DONE}#x`],
  ])('drops %s from the flow', async (_name, next) => {
    await setup();
    await h.call(START(next));
    const rows = await all<{ redirect_path: string | null }>(
      h.env.DB,
      'SELECT redirect_path FROM oidc_flows',
    );
    expect(rows).toHaveLength(1);
    expect(rows[0]?.redirect_path).toBeNull();
  });

  it('keeps a valid done path and other paths', async () => {
    await setup();
    await h.call(START(DONE));
    await h.call(START('/admin/api-keys'));
    const rows = await all<{ redirect_path: string | null }>(
      h.env.DB,
      'SELECT redirect_path FROM oidc_flows ORDER BY expires_at, rowid',
    );
    expect(rows.map((r) => r.redirect_path).sort()).toEqual([DONE, '/admin/api-keys'].sort());
  });
});

describe('the refusal pages report back only with a valid attempt', () => {
  const pages = [
    ['not fresh', stepUpNotFreshPage, 'not_fresh'],
    ['wrong account', stepUpWrongAccountPage, 'wrong_account'],
  ] as const;

  it.each(pages)('%s posts its outcome once', (_name, page, outcome) => {
    const html = page('nonce123', DONE);
    expect(posts(html)).toBe(1);
    expect(html).toContain(`{"type":"step-up","a":"${ATTEMPT}","outcome":"${outcome}"}`);
    expect(html).not.toContain('window.close');
    expect(html).toContain(`next=${encodeURIComponent(DONE)}`);
  });

  it.each(pages)('%s posts nothing without one', (_name, page) => {
    for (const next of [null, '/admin', '/auth/step-up/done?a=bad']) {
      const html = page('nonce123', next);
      expect(posts(html)).toBe(0);
      expect(html).toContain('/auth/oidc/start?prompt=login&amp;max_age=0');
    }
  });
});

describe('a step-up from a sign-in window', () => {
  const sub = (jar: Jar) => jar;
  async function run(same: boolean) {
    await setup();
    const jar: Jar = sub(new Map());
    const me = person();
    await oidcSignIn(h, jar, me);
    const who = same ? me : person();
    h.oidc.addUser(who);
    const start = await h.call(START(DONE), { cookies: jar });
    absorb(jar, start);
    const loc = new URL(start.headers.get('location') ?? '');
    loc.searchParams.set('login_hint', who.sub);
    const authz = await h.oidc.handle(new Request(loc.toString().replace(ISSUER, 'http://mock')));
    const cb = new URL(authz.headers.get('location') ?? '');
    return { jar, out: await h.call(`${cb.pathname}${cb.search}`, { cookies: jar }) };
  }

  it('the same account lands on the done page', async () => {
    const { jar, out } = await run(true);
    expect(out.status).toBe(302);
    expect(out.headers.get('location')).toBe(DONE);
    const done = await h.call(DONE, { cookies: jar });
    expect(done.status).toBe(200);
    expect(await done.text()).toContain('"outcome":"done"');
  });

  it('another account lands on the wrong-account page, which reports it', async () => {
    const { out } = await run(false);
    expect(out.status).toBe(403);
    const html = await out.text();
    expect(html).toContain('Different account');
    expect(html).toContain(`{"type":"step-up","a":"${ATTEMPT}","outcome":"wrong_account"}`);
  });
});
