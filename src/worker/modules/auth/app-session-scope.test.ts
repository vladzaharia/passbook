import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fixtures, makeApiKey, makeUser } from '../../../../test/helpers/index.ts';
import { SESSION_COOKIE } from '../../platform/auth.ts';
import { ManualClock } from '../../platform/clock.ts';
import { createServiceContext } from '../../platform/service-context.ts';
import { resetOidcClientCaches } from './oidc-client.ts';
import { createSession } from './sessions.ts';
import { ANDROID_UA } from './native-test-fixtures.ts';
import { harness, ISSUER, type Jar, type TestHarness } from './test-support.ts';

let h: TestHarness;
let clock: ManualClock;

beforeEach(async () => {
  await resetOidcClientCaches(ISSUER);
  clock = new ManualClock();
  h = await harness({}, { clock });
});
afterEach(() => {
  h.restore();
  vi.restoreAllMocks();
});

/** A real session of an admin, made the way the native exchange makes an app one. */
async function jarOf(client: 'app' | 'web'): Promise<Jar> {
  const user = await makeUser(fixtures(h.env, clock));
  const ctx = createServiceContext(h.env, { clock });
  const session = await createSession(ctx, {
    userId: user.id,
    roles: ['admin'],
    amr: 'oidc',
    ipPrefix: null,
    userAgent: null,
    client,
  });
  return new Map([[SESSION_COOKIE, session.cookieValue]]);
}

const codeOf = async (res: Response) =>
  ((await res.json().catch(() => ({}))) as { code?: string }).code;

// One route per group an app session must not reach (a platform admin's, billing, keys, users, audit,
// identities, SSO and the rest), then the ones it keeps.
const DENIED = [
  '/api/v1/platform/settings',
  '/api/v1/platform/idp',
  '/api/v1/orgs/any/billing',
  '/api/v1/orgs/any/usage',
  '/api/v1/api-keys',
  '/api/v1/users',
  '/api/v1/audit',
  '/api/v1/identities',
  '/api/v1/connections',
  '/api/v1/passes',
  '/api/v1/orgs',
  '/api/v1/scans/export',
  '/api/v1/me/passes',
];
const ALLOWED = [
  '/api/v1/session',
  '/api/v1/scan/session',
  '/api/v1/scanning-sessions',
  '/api/v1/scanners',
  '/api/v1/scan-help',
  '/api/v1/nfc/tags',
  '/api/v1/templates',
  '/api/v1/settings',
  '/api/v1/me/sessions',
];

describe("an admin's app session", () => {
  it.each(DENIED)('is refused on %s with APP_SESSION_SCOPE as problem+json', async (path) => {
    const res = await h.call(path, { cookies: await jarOf('app') });
    expect(res.status).toBe(403);
    expect(res.headers.get('content-type')).toContain('application/problem+json');
    const body = (await res.json()) as { code: string; detail: string };
    expect(body.code).toBe('APP_SESSION_SCOPE');
    expect(body.detail).toBe('The app cannot do this. Use the web console for this.');
  });

  it.each(ALLOWED)('is not refused by the allowlist on %s', async (path) => {
    const res = await h.call(path, { cookies: await jarOf('app') });
    expect(await codeOf(res)).not.toBe('APP_SESSION_SCOPE');
  });

  it('is refused on writes outside the allowlist, before any role or step-up check', async () => {
    const jar = await jarOf('app');
    const res = await h.call('/api/v1/api-keys', { method: 'POST', cookies: jar, json: {} });
    expect(res.status).toBe(403);
    expect(await codeOf(res)).toBe('APP_SESSION_SCOPE');
  });

  it('can read who it is and sign out', async () => {
    const jar = await jarOf('app');
    const me = await h.call('/api/v1/session', { cookies: jar });
    expect(me.status).toBe(200);
    const out = await h.call('/auth/logout', { method: 'POST', cookies: jar });
    expect(await codeOf(out)).not.toBe('APP_SESSION_SCOPE');
  });
});

describe('the same admin on the web', () => {
  it.each(DENIED)('is not refused by the allowlist on %s', async (path) => {
    const res = await h.call(path, { cookies: await jarOf('web') });
    expect(await codeOf(res)).not.toBe('APP_SESSION_SCOPE');
  });
});

describe('an API key', () => {
  it('is never read as an app session', async () => {
    const key = await makeApiKey(fixtures(h.env, clock), { orgId: null, kind: 'platform' });
    for (const path of DENIED) {
      const res = await h.call(path, { headers: key.headers });
      expect(await codeOf(res)).not.toBe('APP_SESSION_SCOPE');
    }
  });
});

describe('a web sign-in started from the app shell', () => {
  const starts: [string, string, boolean][] = [
    ['/auth/oidc/start', 'GET', false],
    ['/auth/magic/request', 'POST', true],
    ['/auth/magic/consume', 'POST', true],
    ['/auth/breakglass', 'POST', true],
  ];

  it.each(starts)('is refused on %s', async (path, method, json) => {
    const res = await h.call(path, {
      method,
      headers: { 'user-agent': ANDROID_UA },
      ...(json ? { json: {} } : {}),
    });
    expect(res.status).toBe(403);
    expect(res.headers.get('content-type')).toContain('text/html');
    expect(res.headers.get('set-cookie')).toBeNull();
  });

  it.each(starts)('is not refused on %s without the shell marker', async (path, method, json) => {
    const res = await h.call(path, {
      method,
      headers: { 'user-agent': 'Mozilla/5.0 (iPhone) Safari' },
      ...(json ? { json: {} } : {}),
    });
    expect(res.status).not.toBe(403);
  });
});
