import { afterEach, describe, expect, it } from 'vitest';
import { run } from '../../platform/db.ts';
import { OIDC_COOKIE } from './cookies.ts';
import {
  authorize,
  newPkce,
  resetFlows,
  sessionRows,
  setCookies,
  startQuery,
} from './native-test-fixtures.ts';
import { NATIVE_STATE_PREFIX, resetOidcClientCaches } from './oidc-client.ts';
import { setOidcTrust } from './oidc-trust-test-fixtures.ts';
import { harness, ISSUER, type Jar, type TestHarness } from './test-support.ts';

let h: TestHarness;
let n = 0;
const person = () => {
  const id = `${++n}-${Math.random().toString(36).slice(2, 8)}`;
  return { sub: `st-${id}`, email: `st${id}@example.test`, name: 'P', groups: ['wallet_users'] };
};

async function setup() {
  await resetOidcClientCaches(ISSUER);
  h = await harness({ OIDC_REQUIRE_AMR: '', OIDC_NATIVE_REQUIRE_AMR: 'phr' });
  await setOidcTrust(h.env.DB, true);
  await resetFlows(h);
}
afterEach(() => h.restore());

async function startedNative() {
  const user = { ...person(), amr: ['phr'] };
  h.oidc.addUser(user);
  const jar: Jar = new Map();
  const start = await h.call(`/auth/native/start?${startQuery(await newPkce())}`, { cookies: jar });
  const location = start.headers.get('location') ?? '';
  const state = new URL(location).searchParams.get('state') ?? '';
  return { jar, user, location, state };
}

async function expectNativeRefusal(res: Response) {
  expect(res.status).toBe(403);
  const body = await res.text();
  expect(body).not.toContain('/login');
  expect(body).not.toContain('/auth/oidc/start');
  expect(setCookies(res).filter((name) => name !== OIDC_COOKIE)).toEqual([]);
  expect(await sessionRows(h)).toEqual([]);
}

const cb = (state: string, code = 'x'.repeat(20)) =>
  `/auth/oidc/callback?code=${code}&state=${encodeURIComponent(state)}`;

describe('native state prefix picks the refusal page', () => {
  it('the native start mints a prefixed state with unchanged entropy', async () => {
    await setup();
    const { state } = await startedNative();
    expect(state.startsWith(NATIVE_STATE_PREFIX)).toBe(true);
    expect(state.slice(NATIVE_STATE_PREFIX.length)).toMatch(/^[A-Za-z0-9_-]{32}$/);
  });

  it('web start mints an unprefixed state', async () => {
    await setup();
    const start = await h.call('/auth/oidc/start', { cookies: new Map() });
    const state = new URL(start.headers.get('location') ?? '').searchParams.get('state') ?? '';
    expect(state).toMatch(/^[A-Za-z0-9_-]{32}$/);
  });

  it('no flow', async () => {
    await setup();
    const jar: Jar = new Map([[OIDC_COOKIE, 'b'.repeat(43)]]);
    await expectNativeRefusal(
      await h.call(cb(`${NATIVE_STATE_PREFIX}${'a'.repeat(32)}`), { cookies: jar }),
    );
  });

  it('no cookie', async () => {
    await setup();
    const { location, user, state } = await startedNative();
    const path = await authorize(h, location, user);
    expect(path).toContain('state=');
    await expectNativeRefusal(await h.call(cb(state), { cookies: new Map() }));
  });

  it('an expired flow', async () => {
    await setup();
    const { jar, user, location } = await startedNative();
    await run(h.env.DB, 'UPDATE oidc_flows SET expires_at = 1');
    await expectNativeRefusal(await h.call(await authorize(h, location, user), { cookies: jar }));
  });

  it('a consumed flow', async () => {
    await setup();
    const { jar, user, location } = await startedNative();
    const path = await authorize(h, location, user);
    expect((await h.call(path, { cookies: new Map(jar) })).status).toBe(302);
    await expectNativeRefusal(await h.call(path, { cookies: jar }));
  });

  it('an unprefixed state keeps the web page', async () => {
    await setup();
    const jar: Jar = new Map([[OIDC_COOKIE, 'b'.repeat(43)]]);
    const res = await h.call(cb('a'.repeat(32)), { cookies: jar });
    expect(res.status).toBe(400);
    expect(await res.text()).toContain('/login');
  });

  it('no state keeps the web page', async () => {
    await setup();
    const res = await h.call('/auth/oidc/callback?code=x', { cookies: new Map() });
    expect(await res.text()).toContain('/login');
  });

  it('the prefix cannot turn a web flow native', async () => {
    await setup();
    const start = await h.call('/auth/oidc/start', { cookies: new Map() });
    const state = new URL(start.headers.get('location') ?? '').searchParams.get('state') ?? '';
    const jar: Jar = new Map();
    const web = await h.call('/auth/oidc/start', { cookies: jar });
    const webState = new URL(web.headers.get('location') ?? '').searchParams.get('state') ?? '';
    expect(state).not.toBe(webState);
    const res = await h.call(cb(`${NATIVE_STATE_PREFIX}${webState}`), { cookies: jar });
    await expectNativeRefusal(res);
    const rows = await h.env.DB.prepare('SELECT count(*) AS n FROM oidc_flows').first<{
      n: number;
    }>();
    expect(rows?.n).toBe(2);
  });

  it('dropping the prefix cannot turn a native flow web', async () => {
    await setup();
    const { jar, state } = await startedNative();
    const res = await h.call(cb(state.slice(NATIVE_STATE_PREFIX.length)), { cookies: jar });
    expect(res.status).toBe(400);
    expect(await res.text()).toContain('/login');
    expect(await sessionRows(h)).toEqual([]);
    const rows = await h.env.DB.prepare('SELECT count(*) AS n FROM oidc_flows').first<{
      n: number;
    }>();
    expect(rows?.n).toBe(1);
  });
});
