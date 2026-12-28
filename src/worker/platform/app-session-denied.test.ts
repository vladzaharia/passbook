import { beforeAll, describe, expect, it } from 'vitest';
import { makeScanner } from '../../../test/helpers/index.ts';
import { setupKit } from '../modules/passes/pass-test-fixtures.ts';
import {
  type AppAuth,
  stateDigest as rawDigest,
  STEP_UP_MS,
  setupAppAuth,
} from './app-session-test-fixtures.ts';
import { first } from './db.ts';

let kit: Awaited<ReturnType<typeof setupKit>>;
let auth: AppAuth;
let passId: string;
let scannerId: string;

beforeAll(async () => {
  kit = await setupKit();
  auth = await setupAppAuth(kit);
  passId = (await kit.pass({ holderEmail: 'holder@example.com' })).id;
  scannerId = (await makeScanner(kit.fx, { orgId: kit.org.id, revoked: true })).id;
});

// Rate-limit counters tick on every request, refused or not.
const stateDigest = async (db: D1Database) => ({ ...(await rawDigest(db)), counters: 0 });

const codeOf = async (res: Response) =>
  ((await res.json().catch(() => ({}))) as { code?: string }).code;

// Routes the app is refused on whatever its role or sign-in, with a body that would otherwise be valid enough to try.
const DENIED_WRITES = (): [string, string, string][] => [
  ['holder assign', 'POST', '/api/v1/holders/assign'],
  ['holder reassign', 'POST', '/api/v1/holders/reassign'],
  ['holder unassign', 'POST', '/api/v1/holders/unassign'],
  ['holder clear-block', 'POST', '/api/v1/holders/clear-block'],
  ['pass restore', 'POST', `/api/v1/passes/${passId}/restore`],
  ['screen preview', 'POST', '/api/v1/screen-preview'],
  ['agreement create', 'POST', '/api/v1/scan-agreements'],
  ['agreement edit', 'PATCH', '/api/v1/scan-agreements/a1'],
  ['agreement version create', 'POST', '/api/v1/scan-agreements/a1/versions'],
  ['agreement version edit', 'PATCH', '/api/v1/scan-agreements/a1/versions/1'],
  ['agreement version publish', 'POST', '/api/v1/scan-agreements/a1/versions/1/publish'],
  ['join code mint', 'POST', '/api/v1/scanning-sessions/s1/join-codes'],
  ['join code revoke', 'DELETE', '/api/v1/scanning-sessions/s1/join-codes/c1'],
];

describe('the deny class for an app session with a fresh sign-in', () => {
  it.each(DENIED_WRITES())(
    'refuses %s with APP_SESSION_SCOPE and changes nothing',
    async (_n, method, path) => {
      const headers = await auth.session('app');
      const before = await stateDigest(kit.env.DB);
      const res = await auth.callJson(method, path, headers, { orgId: kit.org.id });
      await kit.settle();
      expect(res.status).toBe(403);
      expect(await codeOf(res)).toBe('APP_SESSION_SCOPE');
      expect(await stateDigest(kit.env.DB)).toEqual(before);
    },
  );

  it('refuses the join-code list with APP_SESSION_SCOPE', async () => {
    const res = await auth.call(
      '/api/v1/scanning-sessions/s1/join-codes',
      await auth.session('app'),
    );
    expect(res.status).toBe(403);
    expect(await codeOf(res)).toBe('APP_SESSION_SCOPE');
  });

  it.each([
    ['platform scope', '/api/v1/settings?scope=platform'],
    ['no scope', '/api/v1/settings'],
  ])('refuses a settings read with %s', async (_n, path) => {
    const res = await auth.call(path, await auth.session('app'));
    expect(res.status).toBe(403);
    expect(await codeOf(res)).toBe('APP_SESSION_SCOPE');
  });

  it('reads settings with an organization scope', async () => {
    const res = await auth.call(
      `/api/v1/settings?scope=org:${kit.org.id}`,
      await auth.session('app'),
    );
    expect(res.status).toBe(200);
  });

  it('reads platform settings for the same admin on the web', async () => {
    const res = await auth.call('/api/v1/settings?scope=platform', await auth.session('web'));
    expect(await codeOf(res)).not.toBe('APP_SESSION_SCOPE');
  });
});

describe('pair-here with restore', () => {
  const revokedAt = () =>
    first<{ revoked_at: number | null }>(
      kit.env.DB,
      'SELECT revoked_at FROM scanners WHERE id = ?',
      [scannerId],
    );

  it('is refused with APP_SESSION_SCOPE and leaves the revoked scanner revoked', async () => {
    const headers = await auth.session('app');
    const before = await stateDigest(kit.env.DB);
    const res = await auth.callJson(
      'POST',
      `/api/v1/scanners/${scannerId}/pair-here?restore=true`,
      headers,
      {},
    );
    expect(res.status).toBe(403);
    expect(await codeOf(res)).toBe('APP_SESSION_SCOPE');
    expect((await revokedAt())?.revoked_at).not.toBeNull();
    expect(await stateDigest(kit.env.DB)).toEqual(before);
  });

  it('is not refused as out of scope without restore, with a fresh sign-in', async () => {
    const res = await auth.callJson(
      'POST',
      `/api/v1/scanners/${scannerId}/pair-here`,
      await auth.session('app'),
      {},
    );
    expect(await codeOf(res)).not.toBe('APP_SESSION_SCOPE');
  });

  it('is not refused as out of scope with restore on the web', async () => {
    const res = await auth.callJson(
      'POST',
      `/api/v1/scanners/${scannerId}/pair-here?restore=true`,
      await auth.session('web'),
      {},
    );
    expect(await codeOf(res)).not.toBe('APP_SESSION_SCOPE');
  });
});

describe('pairing with restore', () => {
  const pairing = (restore: string) => `/api/v1/scanners/${scannerId}/pairing${restore}`;

  it('is refused with APP_SESSION_SCOPE and leaves the revoked scanner and the rows as they were', async () => {
    const headers = await auth.session('app');
    const before = await stateDigest(kit.env.DB);
    const res = await auth.callJson('POST', pairing('?restore=true'), headers, {});
    expect(res.status).toBe(403);
    expect(await codeOf(res)).toBe('APP_SESSION_SCOPE');
    expect(await stateDigest(kit.env.DB)).toEqual(before);
  });

  it('is not refused as out of scope without restore, with a fresh sign-in', async () => {
    const res = await auth.callJson('POST', pairing(''), await auth.session('app'), {});
    expect(await codeOf(res)).not.toBe('APP_SESSION_SCOPE');
  });

  it('is not refused as out of scope with restore on the web', async () => {
    const res = await auth.callJson(
      'POST',
      pairing('?restore=true'),
      await auth.session('web'),
      {},
    );
    expect(await codeOf(res)).not.toBe('APP_SESSION_SCOPE');
  });
});

describe('a path trick on a refused route', () => {
  const stale = () => kit.clock.now() - STEP_UP_MS - 1;
  // A denied route, then a step-up route with a stale sign-in.
  const TARGETS: [string, string, string, () => number | undefined][] = [
    ['denied read', 'GET', '/api/v1/api-keys', () => undefined],
    ['denied write', 'POST', '/api/v1/holders/assign', () => undefined],
    ['step-up write, stale', 'POST', '/api/v1/scan-staff', stale],
  ];
  const TRICKS: [string, (path: string) => string, Record<string, string>, string?][] = [
    ['a trailing slash', (p) => `${p}/`, {}],
    ['upper case', (p) => p.toUpperCase(), {}],
    ['a doubled leading slash', (p) => `/${p}`, {}],
    ['a doubled inner slash', (p) => p.replace('/v1/', '//v1//'), {}],
    ['a percent-encoded letter', (p) => p.replace('/api/', '/%61pi/'), {}],
    ['an encoded slash', (p) => p.replace('/v1/', '/v1%2F'), {}],
    ['a dot segment', (p) => p.replace('/v1/', '/v1/./'), {}],
    ['a method override to the real method', (p) => p, { 'x-http-method-override': 'POST' }],
    ['a method override to DELETE', (p) => p, { 'x-http-method-override': 'DELETE' }],
    ['a method override header on HEAD', (p) => p, { 'x-method-override': 'GET' }, 'HEAD'],
  ];

  describe.each(TARGETS)('on a %s', (_n, method, path, authTime) => {
    it.each(TRICKS)(
      'with %s is never a success and changes nothing',
      async (_t, shape, extra, as) => {
        const headers = { ...(await auth.session('app', authTime())), ...extra };
        const before = await stateDigest(kit.env.DB);
        const verb = as ?? method;
        const res =
          verb === 'GET' || verb === 'HEAD'
            ? await auth.call(shape(path), headers, { method: verb })
            : await auth.callJson(verb, shape(path), headers, {});
        await kit.settle();
        expect(res.status, `${as ?? method} ${shape(path)}`).toBeGreaterThanOrEqual(300);
        expect(await stateDigest(kit.env.DB)).toEqual(before);
      },
    );

    it('with HEAD is never a success and changes nothing', async () => {
      const headers = await auth.session('app', authTime());
      const before = await stateDigest(kit.env.DB);
      const res = await auth.call(path, headers, { method: 'HEAD' });
      expect(res.status).toBeGreaterThanOrEqual(300);
      expect(await stateDigest(kit.env.DB)).toEqual(before);
    });

    it('with OPTIONS carries no body and changes nothing', async () => {
      const headers = await auth.session('app', authTime());
      const before = await stateDigest(kit.env.DB);
      const res = await auth.call(path, headers, { method: 'OPTIONS' });
      if (res.status < 300) expect((await res.text()).length).toBe(0);
      else expect(res.status).toBeGreaterThanOrEqual(400);
      expect(await stateDigest(kit.env.DB)).toEqual(before);
    });
  });

  it('keeps the exact route refused as the control', async () => {
    const res = await auth.call('/api/v1/api-keys', await auth.session('app'));
    expect(await codeOf(res)).toBe('APP_SESSION_SCOPE');
  });
});
