import { env } from 'cloudflare:workers';
import { beforeEach, describe, expect, it } from 'vitest';
import { setupBlockers } from '../../workers/polaris-binding/src/health-gate.ts';
import { CONFIG_WRITE, pocketRequest } from '../../workers/polaris-binding/src/pocket-http.ts';
import { assertConfigBody, CONFIG_KEYS } from '../../workers/polaris-binding/src/setup-config.ts';
import { CIMD } from './fake-setup.ts';
import { apiKeyDto } from './fixtures.ts';
import {
  baseEnv,
  captureLogs,
  dumpAll,
  ledger,
  NOW,
  resetLedger,
  rows,
  userCtx,
} from './harness.ts';
import { setupCimd, setupCtx } from './setup-harness.ts';

beforeEach(resetLedger);

const PUT = '/api/application-configuration';
const SMTP_SECRET = 'SMTP-SECRET-PASSWORD-1';
const LDAP_SECRET = 'LDAP-SECRET-PASSWORD-2';
const SOURCES = import.meta.glob('../../workers/polaris-binding/src/*.ts', {
  query: '?raw',
  import: 'default',
  eager: true,
}) as Record<string, string>;

/** All 48 keys, with the sign-up policy off and mail set up, as a Polaris ID that needs the write. */
const fullConfig = (over: Record<string, string> = {}): Record<string, string> => ({
  ...Object.fromEntries(CONFIG_KEYS.map((k) => [k, `v-${k}`])),
  allowUserSignups: 'disabled',
  emailVerification: 'disabled',
  requireUserEmail: 'true',
  emailsVerified: 'false',
  signupDefaultUserGroupIDs: '[]',
  smtpHost: 'smtp.test',
  smtpFrom: 'id@example.test',
  smtpPassword: SMTP_SECRET,
  ldapBindPassword: LDAP_SECRET,
  appName: 'Polaris ID',
  ...over,
});

/** The binding over a fake Polaris ID that stores a full-replace PUT of the configuration. */
function start(
  over: Record<string, string> = {},
  o: {
    layout?: 'v2' | 'admin';
    names?: boolean;
    drift?: (body: Record<string, string>) => Record<string, string>;
  } = {},
) {
  const h = setupCimd(o.layout ?? 'v2', { names: o.names });
  h.pocket.s.config = fullConfig(over);
  const puts: Record<string, string>[] = [];
  h.pocket.s.hook = async (method, path) => {
    if (method !== 'PUT' || path !== PUT) return;
    const body = h.pocket.s.seen.at(-1)?.body as Record<string, string>;
    puts.push(body);
    h.pocket.s.config = o.drift ? o.drift({ ...body }) : { ...body };
  };
  h.pocket.s.override = (method, path) => (method === 'PUT' && path === PUT ? {} : undefined);
  return { ...h, puts };
}
const call = (acceptUnverified?: number, over = {}) =>
  ({
    ...setupCtx({ ref: 'cfg-1', ...over }),
    ...(acceptUnverified === undefined ? {} : { acceptUnverified }),
  }) as never;
const ended = (r: Record<string, unknown>) =>
  r.phase === 'end' && r.method === 'ensureSignupSettings';
const later = (h: { clock: { now: number } }) => {
  h.clock.now += 61_000;
};

describe('ensureSignupSettings', () => {
  it('sends the configuration just read with exactly two keys moved', async () => {
    const h = start();
    const before = { ...h.pocket.s.config };
    const out = await h.api.ensureSignupSettings(call());
    expect(out).toEqual({
      changed: true,
      from: { allowUserSignups: 'disabled', emailVerification: 'disabled' },
      to: { allowUserSignups: 'withToken', emailVerification: 'required' },
      unverifiedUsers: 0,
      dryRun: false,
    });
    expect(h.puts).toHaveLength(1);
    const body = h.puts[0] as Record<string, string>;
    expect(Object.keys(body).sort()).toEqual([...CONFIG_KEYS].sort());
    const changed = CONFIG_KEYS.filter((k) => body[k] !== before[k]);
    expect(changed.sort()).toEqual(['allowUserSignups', 'emailVerification']);
    expect(body.allowUserSignups).toBe('withToken');
    expect(body.emailVerification).toBe('required');
    expect(body.smtpPassword).toBe(SMTP_SECRET);
  });

  it('moves only the key that is not at its target, and from open or optional', async () => {
    const h = start({ allowUserSignups: 'open', emailVerification: 'required' });
    await h.api.ensureSignupSettings(call());
    const body = h.puts[0] as Record<string, string>;
    expect([body.allowUserSignups, body.emailVerification]).toEqual(['withToken', 'required']);
    const row = (await ledger()).find(ended);
    expect(row?.reason).toBe('allowUserSignups:open>withToken');
  });

  it('leaves a configuration at its targets alone: no PUT, even with no mail', async () => {
    const h = start({
      allowUserSignups: 'withToken',
      emailVerification: 'required',
      smtpHost: '',
    });
    const out = await h.api.ensureSignupSettings(call());
    expect(out).toMatchObject({ changed: false, unverifiedUsers: 0, dryRun: false });
    expect(h.puts).toEqual([]);
    expect(h.pocket.writes()).toEqual([]);
  });

  it('records key names and policy values in the ledger, never a configuration value', async () => {
    const h = start();
    const logs = await captureLogs(() => h.api.ensureSignupSettings(call()));
    expect(logs.error).toBeUndefined();
    const end = (await ledger()).find(ended);
    expect(end).toMatchObject({
      method: 'ensureSignupSettings',
      target: 'application-configuration',
      delta: 'signup_settings',
      status: '200',
      reason: 'allowUserSignups:disabled>withToken,emailVerification:disabled>required',
    });
    const everything = `${await dumpAll()}${logs.lines.join('\n')}${JSON.stringify(logs.result)}`;
    for (const secret of [SMTP_SECRET, LDAP_SECRET, 'smtp.test', 'id@example.test'])
      expect(everything).not.toContain(secret);
  });

  it('a dry run reads, counts and writes nothing but its dry_run row', async () => {
    const h = start();
    h.pocket.addUser('u1', { emailVerified: false });
    h.pocket.addUser('u2', { emailVerified: true });
    h.pocket.addUser('u3', { emailVerified: false, isAdmin: true });
    const out = await h.api.ensureSignupSettings(call(undefined, { dryRun: true }));
    expect(out).toMatchObject({ changed: true, unverifiedUsers: 1, dryRun: true });
    expect(h.puts).toEqual([]);
    expect((await ledger()).some((r) => r.phase === 'dry_run')).toBe(true);
  });

  it('refuses unverified accounts beyond the count accepted, and goes ahead with it', async () => {
    const h = start();
    h.pocket.addUser('u1', { emailVerified: false });
    await expect(h.api.ensureSignupSettings(call())).rejects.toMatchObject({
      code: 'IDP_REFUSED',
      message: expect.stringContaining('unverified_users:1'),
    });
    expect(h.puts).toEqual([]);
    later(h);
    await expect(h.api.ensureSignupSettings(call(1))).resolves.toMatchObject({
      changed: true,
      unverifiedUsers: 1,
    });
    expect(h.puts).toHaveLength(1);
  });

  it('ties the accept to the count: one more account since the preview refuses', async () => {
    const h = start();
    h.pocket.addUser('u1', { emailVerified: false });
    h.pocket.addUser('u2', { emailVerified: false });
    await expect(h.api.ensureSignupSettings(call(1))).rejects.toMatchObject({
      code: 'IDP_REFUSED',
      message: expect.stringContaining('unverified_users:2'),
    });
    expect(h.puts).toEqual([]);
  });

  it('counts the old accept flag as zero accepted', async () => {
    const h = start();
    h.pocket.addUser('u1', { emailVerified: false });
    const old = { ...setupCtx({ ref: 'cfg-1' }), accept: ['unverified_users'] } as never;
    await expect(h.api.ensureSignupSettings(old)).rejects.toMatchObject({ code: 'IDP_REFUSED' });
    expect(h.puts).toEqual([]);
  });

  it.each([-1, 1.5, Number.NaN, '1'])(
    'refuses acceptUnverified %j before any request',
    async (n) => {
      const h = start();
      await expect(h.api.ensureSignupSettings(call(n as never))).rejects.toThrow(/^IDP_/);
      expect(h.pocket.s.seen).toEqual([]);
    },
  );

  it.each([
    ['not a list', { data: 'x', pagination: { totalPages: 1 } }],
    ['no pagination', { data: [] }],
    ['a non-numeric page count', { data: [], pagination: { totalPages: '1' } }],
    ['no data', { pagination: { totalPages: 1 } }],
    ['more pages than the cap', { data: [], pagination: { totalPages: 99 } }],
  ])('refuses users_unreadable on %s, and never counts it as 0', async (_n, body) => {
    const h = start();
    h.pocket.s.override = (method, path) => {
      if (method === 'PUT' && path === PUT) return {};
      return method === 'GET' && path.startsWith('/api/users?') ? body : undefined;
    };
    await expect(h.api.ensureSignupSettings(call(0))).rejects.toMatchObject({
      code: 'IDP_UNSAFE_CONFIG',
      message: expect.stringContaining('users_unreadable'),
    });
    expect(h.puts).toEqual([]);
  });

  it('charges each user page to setup_read, a dry run included, and caps the pages', async () => {
    const h = start();
    h.pocket.s.override = (method, path) =>
      method === 'GET' && path.startsWith('/api/users?')
        ? { data: [], pagination: { totalPages: 3 } }
        : undefined;
    await h.api.ensureSignupSettings(call(undefined, { dryRun: true }));
    const starts = (await ledger()).filter((r) => r.phase === 'start');
    expect(starts.filter((r) => r.bucket === 'setup_read')).toHaveLength(3);
    expect(starts.filter((r) => r.bucket === 'preview')).toHaveLength(1);
    await resetLedger();
    h.pocket.s.override = (method, path) =>
      method === 'GET' && path.startsWith('/api/users?')
        ? { data: [], pagination: { totalPages: 99 } }
        : undefined;
    await expect(h.api.ensureSignupSettings(call(0, { dryRun: true }))).rejects.toMatchObject({
      message: expect.stringContaining('users_unreadable'),
    });
    const capped = (await ledger()).filter((r) => r.phase === 'start' && r.bucket === 'setup_read');
    expect(capped).toHaveLength(5);
  });

  it('refuses disabled to withToken while default sign-up groups are set', async () => {
    for (const groups of ['["g1"]', 'not json', '{"a":1}']) {
      await resetLedger();
      const h = start({ signupDefaultUserGroupIDs: groups });
      await expect(h.api.ensureSignupSettings(call())).rejects.toMatchObject({
        code: 'IDP_UNSAFE_CONFIG',
        message: expect.stringContaining('signup_default_groups'),
      });
      expect(h.puts).toEqual([]);
    }
  });

  it('does not look at default groups when sign-up is already open', async () => {
    const h = start({ allowUserSignups: 'open', signupDefaultUserGroupIDs: '["g1"]' });
    await expect(h.api.ensureSignupSettings(call())).resolves.toMatchObject({ changed: true });
  });

  it.each([
    [{ accept: 'unverified_users' }],
    [{ accept: ['other'] }],
    [{ accept: ['unverified_users', 'unverified_users'] }],
  ])('refuses a malformed accept %j before any request', async (over) => {
    const h = start();
    await expect(h.api.ensureSignupSettings(setupCtx(over as never))).rejects.toThrow(/^IDP_/);
    expect(h.pocket.s.seen).toEqual([]);
  });

  it.each([
    ['no mail host', { smtpHost: ' ' }, 'signup_needs_mail'],
    ['no sender', { smtpFrom: '' }, 'signup_needs_mail'],
    ['emails verified on', { emailsVerified: 'true' }, 'signup_needs_email_policy'],
    ['email not required', { requireUserEmail: 'false' }, 'signup_needs_email_policy'],
  ])('refuses with %s', async (_n, over, reason) => {
    const h = start(over);
    await expect(h.api.ensureSignupSettings(call())).rejects.toMatchObject({
      code: 'IDP_UNSAFE_CONFIG',
      message: expect.stringContaining(reason),
    });
    expect(h.puts).toEqual([]);
    expect(h.pocket.writes()).toEqual([]);
  });

  it('refuses a configuration with 47 or 49 keys, or an unknown policy value', async () => {
    for (const [i, mutate] of [
      (c: Record<string, string>) => {
        delete c.cimdUrlAllowlist;
      },
      (c: Record<string, string>) => {
        c.futureKey = 'x';
      },
      (c: Record<string, string>) => {
        c.allowUserSignups = 'sometimes';
      },
    ].entries()) {
      await resetLedger();
      const h = start();
      mutate(h.pocket.s.config);
      await expect(h.api.ensureSignupSettings(call())).rejects.toMatchObject({
        code: 'IDP_UNSAFE_CONFIG',
        message: expect.stringContaining('config_layout'),
      });
      expect(h.puts, String(i)).toEqual([]);
    }
  });

  it('refuses a redacted secret: the settings UI is disabled', async () => {
    const h = start({ smtpPassword: 'XXXXXXXXXX' });
    await expect(h.api.ensureSignupSettings(call())).rejects.toMatchObject({
      code: 'IDP_UNSAFE_CONFIG',
      message: expect.stringContaining('config_ui_disabled'),
    });
    expect(h.puts).toEqual([]);
  });

  it('refuses on the admin layout, which has no write', async () => {
    const h = start({}, { layout: 'admin' });
    await expect(h.api.ensureSignupSettings(call())).rejects.toMatchObject({
      code: 'IDP_UNSAFE_CONFIG',
    });
    expect(h.pocket.writes()).toEqual([]);
  });

  it('pauses the binding when the read back differs, and names keys only', async () => {
    const h = start({}, { drift: (b) => ({ ...b, smtpFrom: 'drifted@example.test' }) });
    const logs = await captureLogs(() => h.api.ensureSignupSettings(call()));
    expect(logs.error).toMatchObject({ code: 'IDP_DRIFT' });
    expect((await rows('idp_freezes')).map((r) => r.reason)).toEqual(['config_readback']);
    const text = logs.lines.join('\n');
    expect(text).toContain('idp.config_readback');
    expect(text).toContain('smtpFrom');
    for (const secret of [SMTP_SECRET, LDAP_SECRET, 'drifted@example.test', 'id@example.test'])
      expect(`${text}${await dumpAll()}`).not.toContain(secret);
    later(h);
    await expect(h.api.ensureSignupSettings(call())).rejects.toThrow(/^IDP_FROZEN/);
    expect(h.puts).toHaveLength(1);
  });

  it('treats a PUT that threw as unconfirmed: applied is fine, unapplied freezes', async () => {
    const h = start();
    h.pocket.s.hook = async (method, path) => {
      if (method !== 'PUT' || path !== PUT) return;
      h.pocket.s.config = { ...(h.pocket.s.seen.at(-1)?.body as Record<string, string>) };
      throw new Error(`timeout ${SMTP_SECRET}`);
    };
    await expect(h.api.ensureSignupSettings(call())).resolves.toMatchObject({ changed: true });
    expect(await rows('idp_freezes')).toHaveLength(0);

    await resetLedger();
    const g = start();
    g.pocket.s.hook = async (method, path) => {
      if (method === 'PUT' && path === PUT) throw new Error('timeout');
    };
    await expect(g.api.ensureSignupSettings(call())).rejects.toMatchObject({ code: 'IDP_DRIFT' });
    expect((await rows('idp_freezes')).map((r) => r.reason)).toEqual(['config_readback']);
  });

  it('freezes when the PUT answers 500 and the configuration is not the intended body', async () => {
    const h = start();
    h.pocket.s.hook = undefined;
    h.pocket.s.override = undefined;
    h.pocket.s.failWith = { match: /^PUT /, status: 500 };
    await expect(h.api.ensureSignupSettings(call())).rejects.toMatchObject({ code: 'IDP_DRIFT' });
    expect(await rows('idp_freezes')).toHaveLength(1);
  });

  it('a 4xx answer to the PUT is a plain failure, not a freeze', async () => {
    const h = start();
    h.pocket.s.hook = undefined;
    h.pocket.s.override = undefined;
    h.pocket.s.failWith = { match: /^PUT /, status: 422 };
    await expect(h.api.ensureSignupSettings(call())).rejects.toMatchObject({
      code: 'IDP_CONFLICT',
    });
    expect(await rows('idp_freezes')).toHaveLength(0);
  });

  it('freezes when the read back itself fails', async () => {
    const h = start({}, { names: true });
    let gets = 0;
    h.pocket.s.hook = async (method, path) => {
      if (method === 'PUT' && path === PUT) {
        h.pocket.s.config = { ...(h.pocket.s.seen.at(-1)?.body as Record<string, string>) };
        return;
      }
      if (method === 'GET' && path === `${PUT}/all` && ++gets === 2) throw new Error('down');
    };
    await expect(h.api.ensureSignupSettings(call())).rejects.toMatchObject({ code: 'IDP_DRIFT' });
    expect(await rows('idp_freezes')).toHaveLength(1);
  });

  it('puts no configuration value in an error message or a ledger row on any error path', async () => {
    const cases: [Record<string, string>, (h: ReturnType<typeof start>) => void][] = [
      [{ smtpHost: ' ' }, () => {}],
      [{ emailsVerified: 'true' }, () => {}],
      [{ signupDefaultUserGroupIDs: '["g1"]' }, () => {}],
      [{ smtpPassword: 'XXXXXXXXXX' }, () => {}],
      [{}, (h) => h.pocket.addUser('u1', { emailVerified: false })],
    ];
    for (const [over, prep] of cases) {
      await resetLedger();
      const h = start(over);
      prep(h);
      const err = await h.api.ensureSignupSettings(call()).then(
        () => null,
        (e: Error) => e,
      );
      expect(err).toBeInstanceOf(Error);
      const everything = `${err?.message}${await dumpAll()}`;
      for (const v of [SMTP_SECRET, LDAP_SECRET, 'smtp.test', 'id@example.test'])
        expect(everything).not.toContain(v);
    }
  });

  it('reads no health probe when no group is recorded: there is nothing to compare', async () => {
    const h = start({}, { names: true });
    await h.api.ensureSignupSettings(call());
    expect((await ledger()).filter((r) => r.bucket === 'health')).toEqual([]);
    await resetLedger();
    const g = start();
    later(g);
    await g.api.ensureSignupSettings(call());
    expect((await ledger()).some((r) => r.bucket === 'health')).toBe(true);
  });

  it('pauses when the read back lost a key or the policy did not stick', async () => {
    for (const drift of [
      (b: Record<string, string>) => {
        delete b.autoCreateOidcClientSecret;
        return b;
      },
      (b: Record<string, string>) => ({ ...b, emailVerification: 'disabled' }),
    ]) {
      await resetLedger();
      const h = start({}, { drift });
      await expect(h.api.ensureSignupSettings(call())).rejects.toMatchObject({
        code: 'IDP_DRIFT',
      });
      expect(await rows('idp_freezes')).toHaveLength(1);
    }
  });

  it('accepts a Unicode normalisation of the app name on read back', async () => {
    const h = start({ appName: 'Café' }, { drift: (b) => ({ ...b, appName: 'Café' }) });
    await expect(h.api.ensureSignupSettings(call())).resolves.toMatchObject({ changed: true });
  });

  it('has its own budget: three a day, one a minute', async () => {
    const h = start();
    await h.api.ensureSignupSettings(call());
    await expect(h.api.ensureSignupSettings(call())).rejects.toMatchObject({ code: 'IDP_BUDGET' });
    for (let i = 0; i < 2; i++) {
      later(h);
      h.pocket.s.config = fullConfig();
      await h.api.ensureSignupSettings(call());
    }
    later(h);
    h.pocket.s.config = fullConfig();
    await expect(h.api.ensureSignupSettings(call())).rejects.toMatchObject({ code: 'IDP_BUDGET' });
    expect(h.puts).toHaveLength(3);
  });

  it('is refused while the binding is frozen', async () => {
    const h = start();
    await h.api.freeze('incident_response', userCtx());
    await expect(h.api.ensureSignupSettings(call())).rejects.toThrow(/^IDP_FROZEN/);
    expect(h.puts).toEqual([]);
  });
});

describe('assertConfigBody', () => {
  const pre = fullConfig();
  const body = (over: Record<string, string>) => ({ ...pre, ...over });
  const target = { allowUserSignups: 'withToken', emailVerification: 'required' };

  it('passes the pre-image, and the two targets from their allowed values', () => {
    expect(() => assertConfigBody(pre, { ...pre })).not.toThrow();
    expect(() => assertConfigBody(pre, body(target))).not.toThrow();
    expect(() =>
      assertConfigBody(
        body({ allowUserSignups: 'open', emailVerification: 'optional' }),
        body(target),
      ),
    ).not.toThrow();
  });

  it('refuses an extra key, a missing key and a changed third key', () => {
    expect(() => assertConfigBody(pre, { ...body(target), extra: 'x' })).toThrow();
    const missing = body(target);
    delete (missing as Record<string, string | undefined>).smtpHost;
    expect(() => assertConfigBody(pre, missing)).toThrow();
    expect(() => assertConfigBody(pre, body({ ...target, smtpHost: 'evil.test' }))).toThrow();
    expect(() => assertConfigBody(pre, body({ ...target, ldapEnabled: 'true' }))).toThrow();
  });

  it('refuses a target outside the two values, or a move away from one', () => {
    expect(() => assertConfigBody(pre, body({ allowUserSignups: 'open' }))).toThrow();
    expect(() => assertConfigBody(pre, body({ emailVerification: 'optional' }))).toThrow();
    const on = body(target);
    expect(() =>
      assertConfigBody(on, body({ ...target, emailVerification: 'disabled' })),
    ).toThrow();
    expect(() => assertConfigBody(on, body({ ...target, allowUserSignups: 'disabled' }))).toThrow();
    expect(() => assertConfigBody(body({ ...target, appName: 'x' }), pre)).toThrow();
  });
});

describe('the configuration PUT capability', () => {
  const deps = (calls: string[]) => ({
    now: () => NOW,
    fetch: (async (url: string) => {
      calls.push(String(url));
      return new Response('{}');
    }) as unknown as typeof fetch,
  });

  it('is refused for any caller that does not hold it', async () => {
    const calls: string[] = [];
    for (const payload of [undefined, {}, { [Symbol('config-write')]: true }, { a: 1 }])
      await expect(pocketRequest(baseEnv('v2'), deps(calls), 'PUT', PUT, payload)).rejects.toThrow(
        /^IDP_MISCONFIGURED/,
      );
    expect(calls).toEqual([]);
  });

  it('is sent with the capability on the v2 layout, and nowhere else', async () => {
    const calls: string[] = [];
    await pocketRequest(baseEnv('v2'), deps(calls), 'PUT', PUT, { [CONFIG_WRITE]: true });
    expect(calls).toEqual([`https://id.test${PUT}`]);
    for (const path of [`${PUT}/all`, `${PUT}/test-email`, '/api/admin/application-configuration'])
      await expect(
        pocketRequest(baseEnv('v2'), deps(calls), 'PUT', path, { [CONFIG_WRITE]: true }),
      ).rejects.toThrow(/^IDP_MISCONFIGURED/);
    await expect(
      pocketRequest(baseEnv('admin'), deps(calls), 'PUT', PUT, { [CONFIG_WRITE]: true }),
    ).rejects.toThrow(/^IDP_MISCONFIGURED/);
    expect(calls).toHaveLength(1);
  });

  it('is named only by the HTTP layer and the one module that writes', () => {
    const users = Object.entries(SOURCES)
      .filter(([, text]) => text.includes('CONFIG_WRITE'))
      .map(([name]) => name.split('/').pop())
      .sort();
    expect(users).toEqual(['pocket-http.ts', 'setup-config.ts']);
    const sending = Object.entries(SOURCES)
      .filter(([, text]) => text.includes('CONFIG_PUT'))
      .map(([name]) => name.split('/').pop())
      .sort();
    expect(sending).toEqual(['pocket-http.ts', 'routes.ts', 'setup-config.ts']);
  });
});

describe('health: setupBlock, signup and client', () => {
  it('reports the sign-up facts without a host, an address or a password', async () => {
    const h = start({ signupDefaultUserGroupIDs: '["a","b"]' });
    const health = await h.api.health();
    expect(health.signup).toEqual({
      allowUserSignups: 'disabled',
      emailVerification: 'disabled',
      requireUserEmail: true,
      emailsVerified: false,
      defaultGroups: 2,
      mail: true,
    });
    expect(JSON.stringify(health)).not.toMatch(/smtp\.test|example\.test|SECRET/);
    expect(health.client).toMatchObject({ id: CIMD, restricted: true });
    expect(health.setupBlock).toEqual([]);
    // The fake reports the same facts after a cached read.
    expect((await h.api.health()).signup).toEqual(health.signup);
  });

  it('keeps a sign-up policy reason out of setupBlock but a renamed group in', async () => {
    const h = start();
    expect((await h.api.health()).unsafe.length).toBeGreaterThan(0);
    expect((await h.api.health()).setupBlock).toEqual([]);
    await h.api.placeRoleGroups(setupCtx({ ref: 'p1' }));
    h.pocket.s.groupNames['g-console'] = 'renamed';
    await resetCache();
    const health = await h.api.health();
    expect(health.setupBlock.some((x) => x.startsWith('group_name_mismatch:'))).toBe(true);
    expect(health.setupBlock.every((x) => health.unsafe.includes(x))).toBe(true);
  });

  it('reads every page of API keys and reports the nearest expiry', async () => {
    const h = start();
    h.pocket.s.override = (method, path) => {
      if (method !== 'GET' || !path.startsWith('/api/api-keys')) return undefined;
      const page = Number(/page\]=(\d+)/.exec(path)?.[1] ?? '1');
      const pagination = { totalPages: 2, totalItems: 2, currentPage: page, itemsPerPage: 1 };
      return {
        data: [apiKeyDto(`k${page}`, page === 1 ? '2027-06-01T00:00:00Z' : '2027-01-01T00:00:00Z')],
        pagination,
      };
    };
    expect((await h.api.health()).keyExpiresAt).toBe(Date.parse('2027-01-01T00:00:00Z'));
  });

  describe('setupBlockers', () => {
    const entries = [{ role: 'console' }] as never;
    it('returns the deployment reasons first, then only stale groups', () => {
      expect(setupBlockers(['x', 'group_name_mismatch:console'], { entries }, ['env_a'])).toEqual([
        'env_a',
      ]);
      expect(
        setupBlockers(
          ['signups_not_token', 'group_not_found:dev', 'group_name_mismatch:c'],
          { entries },
          [],
        ),
      ).toEqual(['group_not_found:dev', 'group_name_mismatch:c']);
      expect(setupBlockers(['group_not_found:dev'], { entries: [] }, [])).toEqual([]);
      expect(setupBlockers(['group_not_found:dev'], null, [])).toEqual([]);
    });
  });
});

async function resetCache(): Promise<void> {
  await env.DB.prepare('DELETE FROM idp_health').run();
}
