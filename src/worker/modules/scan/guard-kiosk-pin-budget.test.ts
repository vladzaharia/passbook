import { beforeEach, describe, expect, it } from 'vitest';
import { fakeAuth } from '../../../../test/helpers/index.ts';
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
  it('scales with the staff count and never passes 20', () => {
    expect([10, 100, 1000].map(kioskDailyCap)).toEqual([20, 4, 4]);
    expect(kioskDailyCap(10)).toBe(Math.min(20, pinOnlyDailyCap(10)));
  });

  it('stops a kiosk at the scaled cap, in the org day, with one audit and kiosk copy', async () => {
    for (let i = 0; i < 30; i++) await kit.staff('desk');
    const cap = kioskDailyCap(30);
    expect(cap).toBe(13);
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
});
