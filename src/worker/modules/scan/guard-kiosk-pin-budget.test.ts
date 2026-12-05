import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fakeAuth, makeScanStaff } from '../../../../test/helpers/index.ts';
import { localDate, startOfDay } from '../../../shared/zoned.ts';
import { createApp } from '../../app.ts';
import { all, run } from '../../platform/db.ts';
import { pairKiosk } from '../kiosk/lookup-test-fixtures.ts';
import { createScannerStore } from './auth-store.ts';
import { readOrgTimeZone } from './repo-org-clock.ts';
import { kioskDailyCap, pinOnlyDailyCap } from './staff-pin-only.ts';
import { ORIGIN, type ScanKit, setupScanKit } from './test-kit.ts';

let kit: ScanKit;
let app: ReturnType<typeof createApp>;
let templateId: string;
let zone: string;

beforeEach(async () => {
  kit = await setupScanKit();
  zone = await readOrgTimeZone(kit.env.DB, kit.org.id);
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

const deferred: Promise<unknown>[] = [];
const executionCtx = {
  waitUntil: (p: Promise<unknown>) => void deferred.push(p),
  passThroughOnException: () => undefined,
} as unknown as ExecutionContext;

const miss = async (headers: Record<string, string>) => {
  const res = await app.request(
    `${ORIGIN}/api/v1/scan/staff`,
    {
      method: 'POST',
      headers: { ...headers, 'content-type': 'application/json' },
      body: JSON.stringify({ pin: '999999' }),
    },
    kit.env,
    executionCtx,
  );
  return (await res.json()) as { code?: string; message?: string; detail?: string };
};
const seed = (key: string, window: number, count: number) =>
  run(
    kit.env.DB,
    'INSERT INTO counters (key, window_start, count) VALUES (?, ?, ?) ON CONFLICT (key, window_start) DO UPDATE SET count = excluded.count',
    [key, window, count],
  );
const orgDay = () => startOfDay(localDate(kit.clock.now(), zone), zone);
const audits = (action: string) =>
  all<{ actor_id: string }>(kit.env.DB, 'SELECT actor_id FROM audit_log WHERE action = ?', [
    action,
  ]);
const settle = async () => {
  await Promise.all(deferred.splice(0));
};

describe('kiosk daily PIN budget', () => {
  it('is half the org day budget, between 2 and 20', () => {
    expect([10, 100, 1000].map(kioskDailyCap)).toEqual([20, 2, 2]);
    expect(kioskDailyCap(30)).toBe(Math.floor(pinOnlyDailyCap(30) / 2));
  });

  it('stops a kiosk at the scaled cap, in the org day, with one audit and kiosk copy', async () => {
    for (let i = 0; i < 30; i++) await kit.staff('desk');
    const cap = kioskDailyCap(30);
    expect(cap).toBe(6);
    const k = await pairKiosk(kit, templateId, {}, { settings: { staffSignIn: true } });
    await seed(`scan:pinonly:d:kiosk:${k.id}`, orgDay(), cap - 1);
    expect((await miss(k.headers)).code).toBe('PIN_INVALID');
    await settle();
    expect((await audits('scanner.kiosk_pin_daily_limit')).map((r) => r.actor_id)).toEqual([k.id]);
    const locked = await miss(k.headers);
    expect(locked.code).toBe('KIOSK_PIN_LOCKED');
    expect(JSON.stringify(locked)).toContain('Too many wrong PINs');
    expect(JSON.stringify(locked)).not.toContain('Pick your name');
    expect((await audits('scanner.kiosk_pin_daily_limit')).length).toBe(1);
    const rows = await all<{ key: string; window_start: number }>(
      kit.env.DB,
      "SELECT key, window_start FROM counters WHERE key LIKE 'scan:pinonly:d:%'",
    );
    expect(rows.every((r) => r.window_start === orgDay())).toBe(true);
    expect(rows.some((r) => r.key === `scan:pinonly:d:${kit.org.id}`)).toBe(false);
  });

  it('stops every kiosk of the org at the org-wide kiosk counter', async () => {
    const staff = await kit.staff('desk');
    const a = await pairKiosk(kit, templateId, {}, { settings: { staffSignIn: true } });
    const b = await pairKiosk(kit, templateId, {}, { settings: { staffSignIn: true } });
    const orgCap = pinOnlyDailyCap(1);
    await seed(`scan:pinonly:d:kiosks:${kit.org.id}`, orgDay(), orgCap - 1);
    expect((await miss(a.headers)).code).toBe('PIN_INVALID');
    await settle();
    expect((await audits('scanner.kiosk_pin_org_limit')).map((r) => r.actor_id)).toEqual([a.id]);
    expect((await miss(b.headers)).code).toBe('KIOSK_PIN_LOCKED');
    expect((await audits('scanner.kiosk_pin_org_limit')).length).toBe(1);
    // The org's own PIN-only budget, flag and lockout are untouched; a staff device still signs in.
    const rows = await all<{ key: string }>(kit.env.DB, 'SELECT key FROM counters WHERE count > 0');
    expect(rows.some((r) => r.key === `scan:pinonly:d:${kit.org.id}`)).toBe(false);
    expect(await audits('scan.pin_only_off')).toEqual([]);
    const scan = await kit.scanner({ settings: { staffSignIn: true } });
    const ok = await app.request(
      `${ORIGIN}/api/v1/scan/staff`,
      {
        method: 'POST',
        headers: { ...scan.headers, 'content-type': 'application/json' },
        body: JSON.stringify({ pin: staff.pin }),
      },
      kit.env,
    );
    expect(ok.status).toBe(200);
  });

  it('lets a second kiosk sign in after one kiosk spent its day at 100 staff', async () => {
    for (let i = 0; i < 99; i++) await kit.staff('desk');
    const one = await makeScanStaff(kit.fx, { orgId: kit.org.id, role: 'desk', pin: '654321' });
    const a = await pairKiosk(kit, templateId, {}, { settings: { staffSignIn: true } });
    const b = await pairKiosk(kit, templateId, {}, { settings: { staffSignIn: true } });
    const cap = kioskDailyCap(100);
    expect(cap).toBeLessThan(pinOnlyDailyCap(100));
    for (let i = 0; i < cap; i++) expect((await miss(a.headers)).code).toBe('PIN_INVALID');
    await settle();
    expect((await miss(a.headers)).code).toBe('KIOSK_PIN_LOCKED');
    const ok = await app.request(
      `${ORIGIN}/api/v1/scan/staff`,
      {
        method: 'POST',
        headers: { ...b.headers, 'content-type': 'application/json' },
        body: JSON.stringify({ pin: one.pin }),
      },
      kit.env,
    );
    // The second kiosk's own budget is untouched: the PIN signs in.
    expect(ok.status).toBe(200);
    expect(((await ok.json()) as { code?: string }).code).toBeUndefined();
  });

  it('logs a day lock once, however many hours it lasts', async () => {
    await kit.staff('desk');
    const k = await pairKiosk(kit, templateId, {}, { settings: { staffSignIn: true } });
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    await seed(`scan:pinonly:d:kiosk:${k.id}`, orgDay(), kioskDailyCap(1));
    const locks = () =>
      warn.mock.calls.filter(([line]) => String(line).includes('KIOSK_PIN_LOCKED')).length;
    for (let hour = 0; hour < 3; hour++) {
      expect((await miss(k.headers)).code).toBe('KIOSK_PIN_LOCKED');
      await settle();
      kit.clock.advance(3_600_000);
    }
    expect(locks()).toBe(1);
    warn.mockRestore();
  });

  it('audits a window once even when a refund brings the count back to cap-1', async () => {
    await kit.staff('desk');
    const k = await pairKiosk(kit, templateId, {}, { settings: { staffSignIn: true } });
    const cap = kioskDailyCap(1);
    await seed(`scan:pinonly:d:kiosk:${k.id}`, orgDay(), cap - 1);
    expect((await miss(k.headers)).code).toBe('PIN_INVALID');
    await settle();
    await seed(`scan:pinonly:d:kiosk:${k.id}`, orgDay(), cap - 1);
    expect((await miss(k.headers)).code).toBe('PIN_INVALID');
    await settle();
    expect(
      (await audits('scanner.kiosk_pin_daily_limit')).filter((r) => r.actor_id === k.id).length,
    ).toBe(1);
  });

  it('refuses a staff name from a kiosk without touching a counter', async () => {
    const staff = await kit.staff('desk');
    const k = await pairKiosk(kit, templateId, {}, { settings: { staffSignIn: true } });
    const res = await app.request(
      `${ORIGIN}/api/v1/scan/staff`,
      {
        method: 'POST',
        headers: { ...k.headers, 'content-type': 'application/json' },
        body: JSON.stringify({ staffId: staff.id, pin: staff.pin }),
      },
      kit.env,
    );
    expect(res.status).toBe(400);
    expect(((await res.json()) as { code?: string }).code).toBe('BAD_REQUEST');
    const rows = await all<{ key: string }>(kit.env.DB, 'SELECT key FROM counters');
    expect(rows.filter((r) => r.key.includes(k.id) || r.key.includes(kit.org.id))).toEqual([]);
  });

  it('answers a kiosk with its own code when PIN-only is unavailable', async () => {
    for (let i = 0; i < 101; i++) await kit.staff('desk');
    const k = await pairKiosk(kit, templateId, {}, { settings: { staffSignIn: true } });
    const res = await miss(k.headers);
    expect(res.code).toBe('KIOSK_STAFF_SIGN_IN_OFF');
    expect(JSON.stringify(res)).toContain(
      'Staff sign-in is off on this kiosk. Use a staff device.',
    );
    const staffDevice = await kit.scanner({ settings: { staffSignIn: true } });
    expect((await miss(staffDevice.headers)).code).toBe('STAFF_NAME_REQUIRED');
  });
});
