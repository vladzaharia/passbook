import { afterEach, describe, expect, it } from 'vitest';
import migration from '../../../../migrations/0473_auth_step_up.sql?raw';
import { fixtures, makeUser } from '../../../../test/helpers/index.ts';
import { all, first, run } from '../../platform/db.ts';
import { sha256Hex } from '../../platform/ids.ts';
import { createServiceContext } from '../../platform/service-context.ts';
import { resetOidcClientCaches } from './oidc-client.ts';
import { isSameStepUpUser } from './oidc-sign-in.ts';
import { setOidcTrust } from './oidc-trust-test-fixtures.ts';
import { createSession } from './sessions.ts';
import { oidcSignIn } from './test-oidc.ts';
import { absorb, harness, ISSUER, type Jar, type TestHarness } from './test-support.ts';

const MIGRATION_FILE = '0473_auth_step_up.sql';
const SID = '__Host-wallet_sid';
const STEP_UP = '/auth/oidc/start?prompt=login&max_age=0&next=%2Fadmin%2Fapi-keys';

let h: TestHarness;
let n = 0;
const person = () => {
  const id = `${++n}-${Math.random().toString(36).slice(2, 8)}`;
  return {
    sub: `su-${id}`,
    email: `su${id}@example.test`,
    name: 'Person',
    groups: ['wallet_users'],
  };
};
type Person = ReturnType<typeof person>;

async function setup(env: Parameters<typeof harness>[0] = {}) {
  await resetOidcClientCaches(ISSUER);
  h = await harness(env);
  await setOidcTrust(h.env.DB, true);
}
afterEach(() => h.restore());

const sessions = () =>
  all<{ id_hash: string; user_id: string; amr: string; roles: string; revoked_at: number | null }>(
    h.env.DB,
    'SELECT id_hash, user_id, amr, roles, revoked_at FROM sessions ORDER BY created_at, rowid',
  );

const byId = (rows: Awaited<ReturnType<typeof sessions>>, id: string | undefined) =>
  rows.find((r) => r.id_hash === id);
const added = (before: Awaited<ReturnType<typeof sessions>>, after: typeof before) =>
  after.filter((r) => !before.some((b) => b.id_hash === r.id_hash));
const idOf = (jar: Jar) => sha256Hex(jar.get(SID) ?? '');

/** Start a step-up with the jar's session, authenticate as `who` at the provider, call back. */
async function stepUp(jar: Jar, who: Person) {
  h.oidc.addUser(who);
  const start = await h.call(STEP_UP, { cookies: jar });
  absorb(jar, start);
  const loc = new URL(start.headers.get('location') ?? '');
  loc.searchParams.set('login_hint', who.sub);
  const authz = await h.oidc.handle(new Request(loc.toString().replace(ISSUER, 'http://mock')));
  const cb = new URL(authz.headers.get('location') ?? '');
  return h.call(`${cb.pathname}${cb.search}`, { cookies: jar });
}

describe('a step-up keeps the signed-in person', () => {
  it('the same Polaris ID account gets a fresh session, as before', async () => {
    await setup();
    const jar: Jar = new Map();
    const me = person();
    await oidcSignIn(h, jar, me);
    const old = await idOf(jar);
    const before = await sessions();
    const out = await stepUp(jar, me);
    expect(out.status).toBe(302);
    expect(out.headers.get('location')).toBe('/admin/api-keys');
    const after = await sessions();
    expect(byId(after, old)?.revoked_at).not.toBeNull();
    const [fresh, ...more] = added(before, after);
    expect(more).toHaveLength(0);
    expect(fresh?.revoked_at).toBeNull();
  });

  it('refuses a different account, keeps the old session and makes no new one', async () => {
    await setup();
    const jar: Jar = new Map();
    const me = person();
    await oidcSignIn(h, jar, me);
    const cookie = jar.get(SID);
    const before = await sessions();
    const out = await stepUp(jar, person());
    expect(out.status).toBe(403);
    const html = await out.text();
    expect(html).toContain('Different account');
    expect(html).toContain('Polaris ID account you&#39;re signed in with');
    expect(jar.get(SID)).toBe(cookie);
    const after = await sessions();
    expect(after).toEqual(before);
    expect(byId(after, await idOf(jar))?.revoked_at).toBeNull();
    const me2 = await h.call('/api/v1/session', { cookies: jar });
    expect(((await me2.json()) as { authenticated: boolean }).authenticated).toBe(true);
  });

  it('a start whose next is the done page forces max_age=0 and the same-person guard without the query', async () => {
    await setup();
    const jar: Jar = new Map();
    await oidcSignIn(h, jar, person());
    const start = await h.call(
      '/auth/oidc/start?next=%2Fauth%2Fstep-up%2Fdone%3Fa%3DabcdefghijklmnopqrSTUV',
      {
        cookies: jar,
      },
    );
    const loc = new URL(start.headers.get('location') ?? '');
    expect(loc.searchParams.get('max_age')).toBe('0');
    const rows = await h.env.DB.prepare(
      'SELECT count(*) AS n FROM oidc_flows WHERE step_up_user_id IS NOT NULL',
    ).first<{ n: number }>();
    expect(rows?.n).toBe(1);
    await run(h.env.DB, 'DELETE FROM oidc_flows');
  });

  it('the passkey retry keeps the recorded account: another person is refused', async () => {
    await setup({ OIDC_REQUIRE_AMR: 'phr' });
    const jar: Jar = new Map();
    const me = person();
    await oidcSignIn(h, jar, me);
    const before = await sessions();
    const other = person();
    h.oidc.addUser({ ...me, amr: ['otp'] });
    h.oidc.addUser(other);
    const start = await h.call(STEP_UP, { cookies: jar });
    absorb(jar, start);
    const authorize = async (loc: URL, sub: string) => {
      loc.searchParams.set('login_hint', sub);
      const authz = await h.oidc.handle(new Request(loc.toString().replace(ISSUER, 'http://mock')));
      const cb = new URL(authz.headers.get('location') ?? '');
      return h.call(`${cb.pathname}${cb.search}`, { cookies: jar });
    };
    const retry = await authorize(new URL(start.headers.get('location') ?? ''), me.sub);
    expect(retry.status).toBe(302);
    absorb(jar, retry);
    const out = await authorize(new URL(retry.headers.get('location') ?? ''), other.sub);
    expect(out.status).toBe(403);
    expect(await out.text()).toContain('Different account');
    expect(await sessions()).toEqual(before);
  });

  it('refuses when the browser now holds another session than the one that started it', async () => {
    await setup();
    const jar: Jar = new Map();
    const me = person();
    await oidcSignIn(h, jar, me);
    const start = await h.call(STEP_UP, { cookies: jar });
    absorb(jar, start);
    const second: Jar = new Map(jar);
    const other = person();
    await oidcSignIn(h, second, other);
    const theirs = second.get(SID);
    jar.set(SID, theirs ?? '');
    const before = await sessions();
    h.oidc.addUser(me);
    const loc = new URL(start.headers.get('location') ?? '');
    loc.searchParams.set('login_hint', me.sub);
    const authz = await h.oidc.handle(new Request(loc.toString().replace(ISSUER, 'http://mock')));
    const cb = new URL(authz.headers.get('location') ?? '');
    const out = await h.call(`${cb.pathname}${cb.search}`, { cookies: jar });
    expect(out.status).toBe(403);
    expect(jar.get(SID)).toBe(theirs);
    expect(await sessions()).toEqual(before);
  });

  it('a step-up with no session is a plain sign-in', async () => {
    await setup();
    const jar: Jar = new Map();
    const before = await sessions();
    const out = await stepUp(jar, person());
    expect(out.status).toBe(302);
    expect(added(before, await sessions())).toHaveLength(1);
    const flows = await first<{ n: number }>(
      h.env.DB,
      'SELECT count(*) AS n FROM oidc_flows WHERE step_up_user_id IS NOT NULL',
    );
    expect(flows?.n).toBe(0);
  });

  describe('from an email-link session', () => {
    async function emailSession(jar: Jar) {
      const user = await makeUser(fixtures(h.env, h.clock));
      const ctx = createServiceContext(h.env, { clock: h.clock });
      const s = await createSession(ctx, {
        userId: user.id,
        roles: ['user'],
        amr: 'magic_link',
        ipPrefix: null,
        userAgent: null,
      });
      jar.set(SID, s.cookieValue);
      return user;
    }

    it('refuses another Polaris ID account', async () => {
      await setup();
      const jar: Jar = new Map();
      await emailSession(jar);
      const before = await sessions();
      const out = await stepUp(jar, person());
      expect(out.status).toBe(403);
      const after = await sessions();
      expect(after).toEqual(before);
      expect(byId(after, await idOf(jar))?.revoked_at).toBeNull();
    });

    it('the same person gets an oidc session with the roles of the fresh claims, never more', async () => {
      await setup();
      const jar: Jar = new Map();
      const user = await emailSession(jar);
      const me = { ...person(), email: user.primaryEmail };
      const old = await idOf(jar);
      const before = await sessions();
      const out = await stepUp(jar, me);
      expect(out.status).toBe(302);
      const after = await sessions();
      // The email session itself is never edited: only replaced.
      expect(byId(after, old)).toMatchObject({ amr: 'magic_link', roles: '["user"]' });
      const [fresh] = added(before, after);
      expect(fresh).toMatchObject({ amr: 'oidc', user_id: user.id });
      expect(fresh?.roles).not.toContain('admin');
    });
  });

  it('compares the recorded user with the resolved one', () => {
    expect(isSameStepUpUser('a', 'a')).toBe(true);
    expect(isSameStepUpUser('a', 'b')).toBe(false);
    expect(isSameStepUpUser('a', null)).toBe(false);
  });
});

describe(`migration ${MIGRATION_FILE}`, () => {
  it('adds the step-up columns to oidc_flows', async () => {
    await setup();
    expect(migration).toContain('step_up_user_id');
    const cols = await all<{ name: string }>(
      h.env.DB,
      "SELECT name FROM pragma_table_info('oidc_flows')",
    );
    const names = cols.map((c) => c.name);
    expect(names).toEqual(expect.arrayContaining(['step_up_user_id', 'step_up_amr']));
  });
});
