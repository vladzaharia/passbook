import { beforeAll, describe, expect, it } from 'vitest';
import { APP_STEP_UP_ROUTES } from '../../shared/contracts/app-session-scope.ts';
import { setupKit } from '../modules/passes/pass-test-fixtures.ts';
import {
  type AppAuth,
  STEP_UP_MS,
  setupAppAuth,
  stateDigest,
} from './app-session-test-fixtures.ts';

let kit: Awaited<ReturnType<typeof setupKit>>;
let auth: AppAuth;

beforeAll(async () => {
  kit = await setupKit();
  auth = await setupAppAuth(kit);
});

const ROUTES = APP_STEP_UP_ROUTES.map((route) => {
  const [method = '', template = ''] = route.split(' ');
  return { route, method, path: template.replace(/:[A-Za-z]+/g, 'x') };
});
const codeOf = async (res: Response) =>
  ((await res.json().catch(() => ({}))) as { code?: string }).code;

// The guard on every route, with placeholder ids: it proves the scope check refuses or passes before any
// handler runs. That the refused request would otherwise have changed a row is shown with real rows in
// `app-session-step-up-effects.test.ts`.
describe('the step-up guard on every step-up route (placeholder ids)', () => {
  it('has the 27 routes the policy names', () => {
    expect(ROUTES).toHaveLength(27);
  });

  describe.each(ROUTES)('$route', ({ method, path }) => {
    it('is refused with APP_SESSION_STEP_UP before any handler when the sign-in is stale', async () => {
      const headers = await auth.session('app', kit.clock.now() - STEP_UP_MS - 1);
      const before = await stateDigest(kit.env.DB);
      const res = await auth.callJson(method, path, headers, {});
      expect(res.status).toBe(403);
      expect(await codeOf(res)).toBe('APP_SESSION_STEP_UP');
      expect(await stateDigest(kit.env.DB)).toEqual(before);
    });

    it('is refused when the session has no sign-in time at all', async () => {
      const headers = await auth.session('app', null);
      const res = await auth.callJson(method, path, headers, {});
      expect(res.status).toBe(403);
      expect(await codeOf(res)).toBe('APP_SESSION_STEP_UP');
    });

    it('passes the scope check with a sign-in inside the window', async () => {
      const headers = await auth.session('app', kit.clock.now() - 60_000);
      const res = await auth.callJson(method, path, headers, {});
      expect(['APP_SESSION_STEP_UP', 'APP_SESSION_SCOPE']).not.toContain(await codeOf(res));
    });

    it('passes the scope check exactly at the window boundary', async () => {
      const headers = await auth.session('app', kit.clock.now() - STEP_UP_MS);
      const res = await auth.callJson(method, path, headers, {});
      expect(['APP_SESSION_STEP_UP', 'APP_SESSION_SCOPE']).not.toContain(await codeOf(res));
    });

    it('does not apply to a web session with a stale sign-in', async () => {
      const headers = await auth.session('web', kit.clock.now() - STEP_UP_MS - 1);
      const res = await auth.callJson(method, path, headers, {});
      expect(['APP_SESSION_STEP_UP', 'APP_SESSION_SCOPE']).not.toContain(await codeOf(res));
    });
  });

  it('records the stale refusal for audit with the route template', async () => {
    const before = auth.denied.length;
    const headers = await auth.session('app', kit.clock.now() - STEP_UP_MS - 1);
    await auth.callJson('POST', '/api/v1/scan-staff', headers, {});
    const event = auth.denied.slice(before).find((e) => e.code === 'APP_SESSION_STEP_UP');
    expect(event?.route).toBe('/api/v1/scan-staff');
  });

  it('lets the same session through once the clock is inside the window again', async () => {
    const headers = await auth.session('app', kit.clock.now() - STEP_UP_MS - 1);
    const stale = await auth.callJson('POST', '/api/v1/scan-staff', headers, {});
    expect(await codeOf(stale)).toBe('APP_SESSION_STEP_UP');
    kit.clock.advance(-2);
    const fresh = await auth.callJson('POST', '/api/v1/scan-staff', headers, {});
    kit.clock.advance(2);
    expect(await codeOf(fresh)).not.toBe('APP_SESSION_STEP_UP');
  });
});
