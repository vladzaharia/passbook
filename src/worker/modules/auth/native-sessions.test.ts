import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fixtures, makeUser } from '../../../../test/helpers/index.ts';
import { ManualClock } from '../../platform/clock.ts';
import { first, run } from '../../platform/db.ts';
import { createServiceContext } from '../../platform/service-context.ts';
import { NATIVE_CODE_TTL_MS, NATIVE_FLOW_TTL_MS } from './native-service.ts';
import {
  exchange,
  exchangeRun,
  nativeRows,
  nativeSignIn,
  newPkce,
  resetFlows,
} from './native-test-fixtures.ts';
import { resetOidcClientCaches } from './oidc-client.ts';
import { setOidcTrust } from './oidc-trust-test-fixtures.ts';
import { purgeExpired } from './repo.ts';
import { insertNativeFlow } from './repo-native.ts';
import { createSession, createSessionStore } from './sessions.ts';
import { harness, ISSUER, type TestHarness } from './test-support.ts';

const MIN = 60_000;
const HOUR = 60 * MIN;
const DAY = 24 * HOUR;

let h: TestHarness;
let clock: ManualClock;

beforeEach(async () => {
  await resetOidcClientCaches(ISSUER);
  clock = new ManualClock();
  h = await harness({ OIDC_REQUIRE_AMR: '', OIDC_NATIVE_REQUIRE_AMR: 'phr' }, { clock });
  await setOidcTrust(h.env.DB, true);
  await resetFlows(h);
});
afterEach(() => {
  h.restore();
  vi.restoreAllMocks();
});

type Kind = { name: string; roles: ('admin' | 'user')[]; amr: 'oidc' | 'magic_link' };
const KINDS: Kind[] = [
  { name: 'an admin (1 h idle)', roles: ['admin'], amr: 'oidc' },
  { name: 'a Polaris ID user (7 d idle)', roles: ['user'], amr: 'oidc' },
  { name: 'an email user (30 d idle)', roles: ['user'], amr: 'magic_link' },
];

async function open(kind: Kind, client: 'app' | 'web') {
  const user = await makeUser(fixtures(h.env, clock));
  const ctx = createServiceContext(h.env, { clock });
  const session = await createSession(ctx, {
    userId: user.id,
    roles: kind.roles,
    amr: kind.amr,
    ipPrefix: null,
    userAgent: null,
    client,
  });
  const store = createSessionStore(h.env, clock);
  const row = () =>
    first<{ idle_expires_at: number; expires_at: number }>(
      h.env.DB,
      'SELECT idle_expires_at, expires_at FROM sessions WHERE id_hash = ?',
      [session.idHash],
    );
  return { session, store, row };
}

describe('an app session keeps the D9 limits', () => {
  describe.each(KINDS)('for $name', (kind) => {
    it('starts with 30 minutes idle and 12 hours absolute', async () => {
      const s = await open(kind, 'app');
      const row = await s.row();
      expect([
        (row?.idle_expires_at ?? 0) - clock.now(),
        (row?.expires_at ?? 0) - clock.now(),
      ]).toEqual([30 * MIN, 12 * HOUR]);
      expect(s.session.maxAgeSeconds).toBe(12 * 3600);
    });

    it('still has 30 minutes idle after a touch', async () => {
      const s = await open(kind, 'app');
      clock.advance(10 * MIN);
      expect(await s.store.resolve(s.session.cookieValue)).not.toBeNull();
      const row = await s.row();
      expect((row?.idle_expires_at ?? 0) - clock.now()).toBe(30 * MIN);
    });

    it('ends 31 minutes after the last touch', async () => {
      const s = await open(kind, 'app');
      clock.advance(31 * MIN);
      expect(await s.store.resolve(s.session.cookieValue)).toBeNull();
    });

    it('ends at 12 hours however often it is touched', async () => {
      const s = await open(kind, 'app');
      for (let t = 0; t < 12 * HOUR - 20 * MIN; t += 20 * MIN) {
        clock.advance(20 * MIN);
        expect(await s.store.resolve(s.session.cookieValue)).not.toBeNull();
      }
      clock.advance(25 * MIN);
      expect(await s.store.resolve(s.session.cookieValue)).toBeNull();
    });
  });

  it('leaves a web session on its role limits (a Polaris ID user keeps 8 hours idle, 7 days absolute)', async () => {
    const s = await open({ name: 'web', roles: ['user'], amr: 'oidc' }, 'web');
    const row = await s.row();
    expect([
      (row?.idle_expires_at ?? 0) - clock.now(),
      (row?.expires_at ?? 0) - clock.now(),
    ]).toEqual([8 * HOUR, 7 * DAY]);
    expect(s.session.maxAgeSeconds).toBe(7 * 86400);
  });

  it('leaves a web admin on 1 hour idle and 12 hours absolute', async () => {
    const s = await open({ name: 'web admin', roles: ['admin'], amr: 'oidc' }, 'web');
    const row = await s.row();
    expect((row?.idle_expires_at ?? 0) - clock.now()).toBe(HOUR);
  });
});

describe('the sweep', () => {
  const flow = (id: string, expiresAt: number) =>
    insertNativeFlow(h.env.DB, {
      id,
      challenge: 'c',
      state: 's',
      bindHash: 'b',
      platform: 'ios',
      next: null,
      stepUp: false,
      provider: 'pocketid',
      amr: 'oidc',
      now: clock.now() - 1000,
      expiresAt,
    });
  const ids = async () => (await nativeRows(h)).map((r) => r.id).sort();

  it('removes expired native flows and keeps live ones', async () => {
    await flow('old', clock.now() - 1);
    await flow('live', clock.now() + NATIVE_FLOW_TTL_MS);
    await purgeExpired(h.env.DB, clock.now());
    expect(await ids()).toEqual(['live']);
  });

  it('removes a flow whose handoff code has expired', async () => {
    await flow('coded', clock.now() + NATIVE_FLOW_TTL_MS);
    await sealCode(clock.now() - 1);
    await flow('fresh', clock.now() + NATIVE_FLOW_TTL_MS);
    await purgeExpired(h.env.DB, clock.now());
    expect(await ids()).toEqual(['fresh']);
  });

  it('keeps a flow whose code is still live', async () => {
    await flow('coded', clock.now() + NATIVE_FLOW_TTL_MS);
    await sealCode(clock.now() + NATIVE_CODE_TTL_MS);
    await purgeExpired(h.env.DB, clock.now());
    expect(await ids()).toEqual(['coded']);
  });
});

const sealCode = (codeExpiresAt: number) =>
  run(
    h.env.DB,
    `UPDATE auth_native_flows SET code_hash = 'x', code_expires_at = ?, kek_version = 1, iv = 'i',
       wrapped_dek = 'w', ciphertext = X'00' WHERE id = 'coded'`,
    [codeExpiresAt],
  );

describe('the return page', () => {
  const CODE = 'C'.repeat(43);
  const STATE = 'S'.repeat(22);
  const get = (q: string) => h.call(`/auth/native/return?${q}`);

  it('is never cached, sends no referrer and is not indexed', async () => {
    const res = await get(`code=${CODE}&state=${STATE}`);
    expect(res.status).toBe(200);
    expect(res.headers.get('cache-control')).toContain('no-store');
    expect(res.headers.get('referrer-policy')).toBe('no-referrer');
    expect(res.headers.get('x-robots-tag')).toContain('noindex');
  });

  it('puts the code only in the button link, never in the text', async () => {
    const html = await (await get(`code=${CODE}&state=${STATE}`)).text();
    expect(html).toContain(`code=${CODE}`);
    const text = html
      .replace(/<script[\s\S]*?<\/script>/g, '')
      .replace(/<style[\s\S]*?<\/style>/g, '')
      .replace(/<[^>]*>/g, ' ');
    expect(text).not.toContain(CODE);
    expect(text).not.toContain(STATE);
  });

  it('rebuilds the link on the PUBLIC_BASE_URL host and drops extra parameters', async () => {
    const html = await (
      await get(`code=${CODE}&state=${STATE}&next=https://evil.example&x=%3Cb%3E`)
    ).text();
    expect(html).toContain(
      `${h.env.PUBLIC_BASE_URL.replace(/\/+$/, '')}/auth/native/return?code=${CODE}`,
    );
    expect(html).not.toContain('evil.example');
    expect(html).not.toContain('<b>');
  });

  it('refuses a code of the wrong shape', async () => {
    expect((await get(`code=short&state=${STATE}`)).status).toBe(400);
  });

  it('consumes nothing: the code still exchanges after the page was loaded', async () => {
    const r = await nativeSignIn(h, {
      sub: 'rp-1',
      email: 'rp1@example.test',
      groups: ['wallet_users'],
    });
    await get(`code=${r.code}&state=${r.returnState}`);
    await get(`code=${r.code}&state=${r.returnState}`);
    expect((await exchangeRun(h, r)).res.status).toBe(303);
  });
});

describe('logs', () => {
  it('never carry the code, verifier, binding value or a URL holding them', async () => {
    const lines: string[] = [];
    for (const level of ['log', 'info', 'warn', 'error', 'debug'] as const)
      vi.spyOn(console, level).mockImplementation((...a: unknown[]) => {
        lines.push(a.map(String).join(' '));
      });
    const user = { sub: 'lg-1', email: 'lg1@example.test', groups: ['wallet_users'] };
    const ok = await nativeSignIn(h, user);
    await get_(h, ok);
    await exchangeRun(h, ok, { verifier: `${ok.pkce.verifier.slice(1)}A` });
    const second = await nativeSignIn(h, user);
    await exchangeRun(h, second);
    await exchangeRun(h, second);
    const bad = await newPkce();
    await exchange(h, { code: 'A'.repeat(43), verifier: bad.verifier, binding: bad.binding });
    const out = lines.join('\n');
    expect(out.length).toBeGreaterThan(0);
    for (const secret of [
      ok.code,
      second.code,
      ok.pkce.verifier,
      second.pkce.verifier,
      ok.pkce.binding,
      second.pkce.binding,
      user.email,
    ])
      expect(out).not.toContain(secret ?? 'unreachable');
    expect(out).not.toMatch(/native\/return\?[^"\s]*code=/);
  });
});

const get_ = (t: TestHarness, r: { code: string | null; returnState: string | null }) =>
  t.call(`/auth/native/return?code=${r.code}&state=${r.returnState}`);
