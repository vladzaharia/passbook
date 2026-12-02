import { beforeAll, describe, expect, it } from 'vitest';
import { makeScanner } from '../../../test/helpers/index.ts';
import { setupKit } from '../modules/passes/pass-test-fixtures.ts';
import {
  type AppAuth,
  STEP_UP_MS,
  setupAppAuth,
  stateDigest,
} from './app-session-test-fixtures.ts';
import { all } from './db.ts';

let kit: Awaited<ReturnType<typeof setupKit>>;
let auth: AppAuth;
let passId: string;

beforeAll(async () => {
  kit = await setupKit();
  auth = await setupAppAuth(kit);
  passId = (await kit.pass({ holderEmail: 'holder@example.com' })).id;
});

const codeOf = async (res: Response) =>
  ((await res.json().catch(() => ({}))) as { code?: string }).code;

describe('an allowed route for an app session', () => {
  // One per group; a stale sign-in on purpose, so none of these needs a step-up.
  const GROUPS: [string, () => string][] = [
    ['scan', () => `/api/v1/scan/session?orgId=${kit.org.id}&timeZone=UTC`],
    ['pass read', () => `/api/v1/passes/${passId}`],
    ['holder read', () => `/api/v1/holders?orgId=${kit.org.id}`],
    ['tag link', () => `/api/v1/nfc/tags?orgId=${kit.org.id}`],
    ['roll call', () => `/api/v1/roll-calls?orgId=${kit.org.id}`],
    ['own passes', () => '/api/v1/me/passes'],
    ['org workspace', () => `/api/v1/orgs/${kit.org.id}/workspace`],
    ['settings read', () => `/api/v1/settings?scope=org:${kit.org.id}`],
  ];

  it.each(GROUPS)(
    'answers 2xx on the %s group, as it does for the web session',
    async (_g, path) => {
      const stale = kit.clock.now() - STEP_UP_MS * 5;
      const web = await auth.call(path(), await auth.session('web'));
      const app = await auth.call(path(), await auth.session('app', stale));
      expect(web.status).toBeGreaterThanOrEqual(200);
      expect(web.status, await web.clone().text()).toBeLessThan(300);
      expect(app.status).toBe(web.status);
    },
  );
});

describe('resend-email from an app session', () => {
  const outbox = (id: string) =>
    all<{ payload: string }>(
      kit.env.DB,
      "SELECT payload FROM outbox WHERE pass_id = ? AND kind = 'email'",
      [id],
    );

  it.each([
    ['a recipient', { to: 'other@example.com' }],
    ['the holder address as a recipient', { to: 'holder@example.com' }],
    ['attach true', { attach: true }],
    ['attach false', { attach: false }],
  ])('is refused with APP_SESSION_SCOPE for %s and sends nothing', async (_n, body) => {
    const pass = await kit.pass({ holderEmail: 'holder@example.com' });
    const headers = await auth.session('app');
    const res = await auth.callJson(
      'POST',
      `/api/v1/passes/${pass.id}/resend-email`,
      headers,
      body,
    );
    await kit.settle();
    expect(res.status).toBe(403);
    expect(await codeOf(res)).toBe('APP_SESSION_SCOPE');
    expect(await outbox(pass.id)).toEqual([]);
    expect(kit.mailer.sent).toEqual([]);
  });

  it('queues the pass email to the holder address when the body is empty', async () => {
    const pass = await kit.pass({ holderEmail: 'holder@example.com' });
    const res = await auth.callJson(
      'POST',
      `/api/v1/passes/${pass.id}/resend-email`,
      await auth.session('app'),
      {},
    );
    expect(res.status).toBe(202);
    const rows = await outbox(pass.id);
    expect(JSON.parse(rows[0]?.payload ?? '{}')).toMatchObject({
      to: 'holder@example.com',
      attach: false,
    });
  });

  it('still lets a web session send to another address', async () => {
    const pass = await kit.pass({ holderEmail: 'holder@example.com' });
    const res = await auth.callJson(
      'POST',
      `/api/v1/passes/${pass.id}/resend-email`,
      await auth.session('web'),
      { to: 'other@example.com' },
    );
    expect(res.status).toBe(202);
    const rows = await outbox(pass.id);
    expect(JSON.parse(rows[0]?.payload ?? '{}')).toMatchObject({ to: 'other@example.com' });
  });
});

describe('what an app session can read without a step-up', () => {
  const STALE = () => kit.clock.now() - STEP_UP_MS * 5;
  const SECRET_KEYS =
    /"(code|pairing|token|tokenHash|csrfSecret|csrf_secret|token_hash|pairUrl)"\s*:/;
  let code = '';
  let scannerId = '';
  let token = '';

  beforeAll(async () => {
    const scanner = await makeScanner(kit.fx, { orgId: kit.org.id });
    scannerId = scanner.id;
    token = scanner.token;
    const web = await auth.callJson(
      'POST',
      `/api/v1/scanners/${scannerId}/pairing`,
      await auth.session('web'),
      {},
    );
    code = ((await web.json()) as { code?: string }).code ?? '';
  });

  const READS = [
    () => '/api/v1/scanners',
    () => `/api/v1/scanners/${scannerId}`,
    () => `/api/v1/scanners/${scannerId}/pairing`,
    () => '/api/v1/scan-setups',
    () => `/api/v1/scan/devices?orgId=${kit.org.id}&timeZone=UTC`,
  ];

  it('created a pairing code to look for', () => {
    expect(code.length).toBeGreaterThan(0);
  });

  it.each(READS)('returns no pairing code, device token or credential from %s', async (path) => {
    const res = await auth.call(path(), await auth.session('app', STALE()));
    const text = await res.text();
    expect(res.status, text).toBe(200);
    expect(text).not.toContain(code);
    expect(text).not.toContain(token);
    expect(text).not.toMatch(SECRET_KEYS);
    expect(text).not.toContain('#pair=');
  });

  it('does not change state on those reads', async () => {
    const before = await stateDigest(kit.env.DB);
    for (const path of READS) await auth.call(path(), await auth.session('app', STALE()));
    const after = await stateDigest(kit.env.DB);
    expect({ ...after, sessions: 0 }).toEqual({ ...before, sessions: 0 });
  });
});
