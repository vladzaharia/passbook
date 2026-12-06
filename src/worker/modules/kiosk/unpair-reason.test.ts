import { describe, expect, it } from 'vitest';
import { fakeRateLimiter, makeSession, makeUser } from '../../../../test/helpers/index.ts';
import { createApp } from '../../app.ts';
import { denyAllStores } from '../../platform/auth.ts';
import { first } from '../../platform/db.ts';
import { createSessionStore } from '../auth/sessions.ts';
import { createScannerStore } from '../scan/auth-store.ts';
import { grantScanMembership, ORIGIN } from '../scan/test-kit.ts';
import { boundKiosk, menuKit, send } from './staff-menu-test-fixtures.ts';

const m = menuKit();

const admin = async () => {
  const user = await makeUser(m().kit.fx);
  await grantScanMembership(m().kit.fx, m().kit.org.id, user.id, ['org_admin']);
  return makeSession(m().kit.fx, { userId: user.id, roles: ['user'] });
};

const realApp = () =>
  createApp({
    clock: m().kit.clock,
    stores: {
      ...denyAllStores,
      sessions: createSessionStore(m().kit.env, m().kit.clock),
      scanners: createScannerStore(m().kit.env, m().kit.clock),
    },
  });

const api = (method: string, path: string, headers: Record<string, string>, body?: unknown) =>
  Promise.resolve(
    realApp().request(
      `${ORIGIN}/api/v1${path}`,
      {
        method,
        headers: {
          ...headers,
          origin: ORIGIN,
          'sec-fetch-site': 'same-origin',
          ...(body === undefined ? {} : { 'content-type': 'application/json' }),
        },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      },
      m().kit.env,
    ),
  );

describe('a removed kiosk says why', () => {
  it('unpair, re-pair, then an admin removal is not reported as unpaired', async () => {
    Object.assign(m().kit.env, { RL_SCAN_PAIR: fakeRateLimiter({ limit: 1000 }) });
    const { staff, k } = await boundKiosk(m(), 'manager');
    const out = await send(m(), 'POST', '/kiosk/staff/exit', k.headers, { pin: staff.pin });
    expect(out.status).toBe(200);
    const session = await admin();
    const issued = await api('POST', `/scanners/${k.id}/pairing?restore=true`, session.headers);
    expect(issued.status).toBe(200);
    const column = () =>
      first<{ revoked_reason: string | null }>(
        m().kit.env.DB,
        'SELECT revoked_reason FROM scanners WHERE id = ?',
        [k.id],
      );
    expect(await column()).toEqual({ revoked_reason: null });
    const { code } = (await issued.json()) as { code: string };
    const paired = await api('POST', '/scan/pair', {}, { code });
    expect(paired.status).toBe(200);
    const cookie = (paired.headers.get('set-cookie') ?? '').split(';')[0] ?? '';
    const removed = await api('POST', `/scanners/${k.id}/revoke`, session.headers);
    expect(removed.status).toBe(200);
    const next = await api('GET', '/scan/kiosk/config', { cookie });
    expect(next.status).toBe(401);
    expect(await next.json()).toMatchObject({
      code: 'SCANNER_REVOKED',
      reason: 'removed',
      deviceId: k.id,
      orgId: m().kit.org.id,
    });
    expect(await column()).toEqual({ revoked_reason: null });
  });
});
