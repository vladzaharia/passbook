import {
  fakeAuth,
  makeSession,
  makeUser,
  type SessionFixture,
} from '../../../../test/helpers/index.ts';
import { createApp } from '../../app.ts';
import { run } from '../../platform/db.ts';
import { createSessionStore } from '../auth/sessions.ts';
import { createScannerStore } from './auth-store.ts';
import { grantScanMembership, ORIGIN, type ScanKit, setupScanKit } from './test-kit.ts';

/** A staff-only person (live link, no membership, Polaris ID session) and a staff-sign-in scanning session. */
export async function setupStaffLinkKit(env: Record<string, string> = {}) {
  const kit: ScanKit = await setupScanKit();
  Object.assign(kit.env, env);
  const fake = fakeAuth(ORIGIN);
  const app = createApp({
    stores: {
      ...fake.stores,
      sessions: createSessionStore(kit.env, kit.clock),
      scanners: createScannerStore(kit.env, kit.clock),
    },
    clock: kit.clock,
  });
  const user = await makeUser(kit.fx);
  const login = await makeSession(kit.fx, { userId: user.id });
  const adminUser = await makeUser(kit.fx);
  const adminLogin = await makeSession(kit.fx, { userId: adminUser.id, roles: ['admin', 'user'] });
  await grantScanMembership(kit.fx, kit.org.id, adminUser.id);
  const staff = await kit.staff('door');
  await run(kit.env.DB, 'UPDATE scan_staff SET user_id = ? WHERE id = ?', [user.id, staff.id]);
  const sessionId = kit.fx.ids.id();
  const seed = await kit.scanner();
  await run(
    kit.env.DB,
    `INSERT INTO scanning_sessions (id, org_id, mode, name, status, settings, time_zone, created_at, updated_at)
     SELECT ?, ?, mode, 'Door', 'active', json_set(settings, '$.staffSignIn', json('true')), time_zone, 1, 1 FROM scanners WHERE id = ?`,
    [sessionId, kit.org.id, seed.id],
  );
  const call = (
    method: string,
    path: string,
    headers: Record<string, string>,
    body?: unknown,
    env: unknown = kit.env,
  ) =>
    Promise.resolve(
      app.request(
        `${ORIGIN}/api/v1${path}`,
        {
          method,
          headers: {
            ...headers,
            origin: ORIGIN,
            ...(body === undefined ? {} : { 'content-type': 'application/json' }),
          },
          ...(body === undefined ? {} : { body: JSON.stringify(body) }),
        },
        env as typeof kit.env,
      ),
    );
  const join = (env?: unknown, headers: Record<string, string> = login.headers) =>
    call(
      'POST',
      '/scanning-sessions/join-staff',
      headers,
      { sessionId, deviceKey: kit.fx.ids.id() },
      env,
    );
  const admin = adminLogin.headers;
  return { kit, app, user, login, admin, adminUser, staff, sessionId, call, join } as const;
}

export type StaffLinkKit = Awaited<ReturnType<typeof setupStaffLinkKit>>;
export type { SessionFixture };
