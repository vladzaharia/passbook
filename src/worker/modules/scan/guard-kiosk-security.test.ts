import { Hono } from 'hono';
import { beforeEach, describe, expect, it } from 'vitest';
import { fakeAuth } from '../../../../test/helpers/index.ts';
import { createApp } from '../../app.ts';
import { all, run } from '../../platform/db.ts';
import { pairKiosk } from '../kiosk/lookup-test-fixtures.ts';
import type { ScanActor } from './actor.ts';
import { kioskPrincipal, withRole } from './actor.ts';
import { createScannerStore } from './auth-store.ts';
import { kioskRole, patternsOf, routeAllowed } from './guard-kiosk.ts';
import { KIOSK_PIN_HOURLY_CAP } from './staff-pin-only.ts';
import { ORIGIN, type ScanKit, setupScanKit } from './test-kit.ts';

let kit: ScanKit;
let app: ReturnType<typeof createApp>;
let templateId: string;

beforeEach(async () => {
  kit = await setupScanKit();
  const fake = fakeAuth(ORIGIN);
  fake.bindSessions(kit.env.DB, kit.clock);
  app = createApp({
    stores: { ...fake.stores, scanners: createScannerStore(kit.env, kit.clock) },
    clock: kit.clock,
  });
  templateId = await kit.scanTemplate('Gym', {
    actions: [{ id: 'enter', label: 'Check in', kind: 'check_in' }],
  });
});

const send = (method: string, path: string, headers: Record<string, string>, body?: unknown) =>
  Promise.resolve(
    app.request(
      `${ORIGIN}/api/v1/scan${path}`,
      {
        method,
        headers: { ...headers, 'content-type': 'application/json' },
        ...(method === 'GET' || method === 'DELETE' || method === 'HEAD'
          ? {}
          : { body: JSON.stringify(body ?? {}) }),
      },
      kit.env,
    ),
  );
const codeOf = async (res: Response) =>
  ((await res.json().catch(() => ({}))) as { code?: string }).code;
const seenAt = async (id: string) =>
  (
    await all<{ staff_seen_at: number | null }>(
      kit.env.DB,
      'SELECT staff_seen_at FROM scanners WHERE id = ?',
      [id],
    )
  )[0]?.staff_seen_at;

describe('guest traffic does not keep a staff binding alive', () => {
  it('leaves staff_seen_at alone on a guest call', async () => {
    const staff = await kit.staff('manager');
    const seen = kit.clock.now() - 55_000;
    const k = await pairKiosk(
      kit,
      templateId,
      {},
      {
        staffId: staff.id,
        staffSeenAt: seen,
        settings: { staffSignIn: true },
      },
    );
    const res = await send('POST', '/kiosk/lookup', k.headers, { kind: 'email', value: 'a@b.co' });
    expect(res.status).toBe(200);
    expect(await seenAt(k.id)).toBe(seen);
  });
});

describe('a kiosk never sets a PIN', () => {
  it('refuses POST /scan/staff/pin', async () => {
    const k = await pairKiosk(kit, templateId);
    const res = await send('POST', '/staff/pin', k.headers);
    expect([res.status, await codeOf(res)]).toEqual([403, 'KIOSK_NOT_ALLOWED']);
  });

  it('refuses a sign-in that needs a new PIN, and a staff device still signs in', async () => {
    const staff = await kit.staff('desk');
    await run(kit.env.DB, 'UPDATE scan_staff SET pin_reset_required = 1 WHERE id = ?', [staff.id]);
    const k = await pairKiosk(kit, templateId, {}, { settings: { staffSignIn: true } });
    const res = await send('POST', '/staff', k.headers, { staffId: staff.id, pin: staff.pin });
    expect([res.status, await codeOf(res)]).toEqual([409, 'KIOSK_PIN_RESET']);
    expect(
      await all(kit.env.DB, 'SELECT id FROM scanners WHERE id = ? AND staff_id IS NOT NULL', [
        k.id,
      ]),
    ).toEqual([]);
    const scan = await kit.scanner({ settings: { staffSignIn: true } });
    const ok = await send('POST', '/staff', scan.headers, { staffId: staff.id, pin: staff.pin });
    expect(ok.status).toBe(200);
  });
});

describe('kiosk PIN misses spend the device budget, not the org', () => {
  it('stops the device after its cap and leaves the org budget and PIN-only alone', async () => {
    const staff = await kit.staff('desk');
    const k = await pairKiosk(kit, templateId, {}, { settings: { staffSignIn: true } });
    const codes: (string | undefined)[] = [];
    for (let i = 0; i < KIOSK_PIN_HOURLY_CAP + 1; i++)
      codes.push(await codeOf(await send('POST', '/staff', k.headers, { pin: '999999' })));
    expect(codes[0]).toBe('PIN_INVALID');
    for (const code of codes)
      expect(['PIN_INVALID', 'RATE_LIMITED', 'KIOSK_PIN_LOCKED']).toContain(code);
    const rows = await all<{ key: string }>(kit.env.DB, 'SELECT key FROM counters WHERE count > 0');
    const org = rows.filter(
      (r) =>
        r.key.startsWith('scan:pinonly:') &&
        r.key.endsWith(`:${kit.org.id}`) &&
        !r.key.includes(':kiosks:'),
    );
    expect(org).toEqual([]);
    const scan = await kit.scanner({ settings: { staffSignIn: true } });
    const ok = await send('POST', '/staff', scan.headers, { pin: staff.pin });
    expect(ok.status).toBe(200);
  });
});

describe('the kiosk role', () => {
  const actor = (staff: { role: string } | null, role = 'desk') =>
    ({ terminal: false, staff, role }) as unknown as ScanActor;

  it('is null for a guest route whatever the device role without sign-in says', async () => {
    const a = actor(null);
    kioskRole(a, { guestOnly: true, staffOnly: false });
    expect(a.role).toBeNull();
    const k = await pairKiosk(
      kit,
      templateId,
      {},
      { settings: { staffSignIn: false, roleWithoutSignIn: 'desk' } },
    );
    const res = await send('POST', '/kiosk/lookup', k.headers, { kind: 'email', value: 'a@b.co' });
    expect(res.status).toBe(200);
  });

  it('withRole gives a kiosk with nobody signed in no role, and other devices their own', () => {
    const device = (deviceRole: string) =>
      ({
        terminal: false,
        scanner: { deviceRole },
        settings: { staffSignIn: false, roleWithoutSignIn: 'desk' },
      }) as unknown as ScanActor;
    expect(withRole(device('kiosk'), null).role).toBeNull();
    expect(withRole(device('scanner'), null).role).toBe('desk');
    // The kiosk's own acts (Find me, code, confirm) still run as the device.
    expect(kioskPrincipal(device('kiosk')).role).toBe('desk');
  });

  it('needs a signed-in person on a staff route other than sign-in and sign-out', () => {
    expect(() => kioskRole(actor(null), { guestOnly: false, staffOnly: true })).toThrow(
      expect.objectContaining({ code: 'STAFF_REQUIRED' }),
    );
    const a = actor({ role: 'manager' });
    kioskRole(a, { guestOnly: false, staffOnly: true });
    expect(a.role).toBe('manager');
    const out = actor(null);
    kioskRole(out, { guestOnly: false, staffOnly: false });
    expect(out.role).toBeNull();
  });
});

describe('the allow-list reads every matched handler', () => {
  it('denies a route when an earlier same-method handler is not allowed', async () => {
    const seen: string[][] = [];
    const probe = new Hono();
    probe.get('/api/v1/scan/kiosk/*', async (c, next) => {
      seen.push(patternsOf(c as unknown as Parameters<typeof patternsOf>[0]));
      await next();
    });
    probe.get('/api/v1/scan/kiosk/config', (c) => c.text('ok'));
    await probe.request('/api/v1/scan/kiosk/config');
    expect(seen[0]).toEqual(['/scan/kiosk/*', '/scan/kiosk/config']);
    expect(routeAllowed('GET', ['/scan/kiosk/config'])).toBe(true);
    expect(routeAllowed('GET', seen[0] ?? [])).toBe(false);
    expect(routeAllowed('GET', [])).toBe(false);
  });

  it('fails closed for HEAD', async () => {
    const k = await pairKiosk(kit, templateId);
    const res = await send('HEAD', '/kiosk/hosts', k.headers);
    expect(res.status).toBe(403);
  });
});

describe('paused', () => {
  it('refuses a guest code and the host picker while paused', async () => {
    const k = await pairKiosk(kit, templateId);
    await run(kit.env.DB, 'UPDATE scanners SET paused_at = ? WHERE id = ?', [
      kit.clock.now(),
      k.id,
    ]);
    for (const [method, path] of [
      ['POST', '/kiosk/code'],
      ['GET', '/kiosk/hosts'],
    ] as const) {
      const res = await send(method, path, k.headers);
      expect([path, res.status, await codeOf(res)]).toEqual([path, 409, 'KIOSK_PAUSED']);
    }
  });
});
