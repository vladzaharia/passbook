import { beforeAll, describe, expect, it } from 'vitest';
import { setupKit } from '../modules/passes/pass-test-fixtures.ts';
import { type AppAuth, ORIGIN, setupAppAuth } from './app-session-test-fixtures.ts';

let kit: Awaited<ReturnType<typeof setupKit>>;
let auth: AppAuth;

beforeAll(async () => {
  kit = await setupKit();
  auth = await setupAppAuth(kit);
});

const codeOf = async (res: Response) =>
  ((await res.json().catch(() => ({}))) as { code?: string }).code;
const upgradeHeaders = { upgrade: 'websocket', origin: ORIGIN };
const scopeDenials = () => auth.denied.filter((e) => e.code === 'APP_SESSION_SCOPE').length;

describe('the live socket for an app session', () => {
  const live = () => `/api/v1/scan/live?orgId=${kit.org.id}&timeZone=UTC`;

  it('is in scope: the upgrade is not refused with APP_SESSION_SCOPE', async () => {
    const res = await auth.call(live(), { ...(await auth.session('app')), ...upgradeHeaders });
    expect(await codeOf(res)).not.toBe('APP_SESSION_SCOPE');
  });

  it('is in scope with a stale sign-in, as it needs no step-up', async () => {
    const stale = kit.clock.now() - 10 * 600_000;
    const res = await auth.call(live(), {
      ...(await auth.session('app', stale)),
      ...upgradeHeaders,
    });
    expect(await codeOf(res)).not.toBe('APP_SESSION_STEP_UP');
  });

  it('is refused from a foreign origin', async () => {
    const res = await auth.call(live(), {
      ...(await auth.session('app')),
      ...upgradeHeaders,
      origin: 'https://evil.test',
    });
    expect([401, 403]).toContain(res.status);
    expect(res.status).not.toBe(101);
  });

  it('does not make a refused route reachable by carrying an upgrade header', async () => {
    const res = await auth.call('/api/v1/api-keys', {
      ...(await auth.session('app')),
      ...upgradeHeaders,
    });
    expect(res.status).toBe(403);
    expect(await codeOf(res)).toBe('APP_SESSION_SCOPE');
  });
});

describe('the scan guard path for an app session', () => {
  it('serves an allowed scan route to the app session', async () => {
    const res = await auth.call(
      `/api/v1/scan/session?orgId=${kit.org.id}&timeZone=UTC`,
      await auth.session('app'),
    );
    expect(res.status).toBe(200);
  });

  it('refuses a scan-adjacent route that is not on the allowlist', async () => {
    const res = await auth.call('/api/v1/scans/export', await auth.session('app'));
    expect(res.status).toBe(403);
    expect(await codeOf(res)).toBe('APP_SESSION_SCOPE');
  });
});

describe('a public page with an app session that is out of scope', () => {
  it('serves the key-callable OpenAPI document, as it does for a signed-out visitor', async () => {
    const out = await (await auth.call('/api/v1/openapi.json', {})).text();
    const app = await auth.call('/api/v1/openapi.json', await auth.session('app'));
    expect(app.status).toBe(200);
    expect(await app.text()).toBe(out);
  });

  it('serves a web admin the full document, which differs', async () => {
    const out = await (await auth.call('/api/v1/openapi.json', {})).text();
    const web = await (await auth.call('/api/v1/openapi.json', await auth.session('web'))).text();
    expect(web).not.toBe(out);
  });

  it('writes no denial audit event for the quiet read', async () => {
    const before = scopeDenials();
    await auth.call('/api/v1/openapi.json', await auth.session('app'));
    await auth.call('/api/v1/docs', await auth.session('app'));
    expect(scopeDenials()).toBe(before);
  });

  it('writes no audit row in the database either', async () => {
    const count = async () =>
      (await kit.env.DB.prepare('SELECT COUNT(*) AS n FROM audit_log').first<{ n: number }>())?.n;
    const before = await count();
    await auth.call('/api/v1/openapi.json', await auth.session('app'));
    expect(await count()).toBe(before);
  });

  it('still records the denial on a route that needs a session', async () => {
    const before = scopeDenials();
    await auth.call('/api/v1/api-keys', await auth.session('app'));
    expect(scopeDenials()).toBe(before + 1);
  });
});
