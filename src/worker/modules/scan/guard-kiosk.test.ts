import { beforeEach, describe, expect, it } from 'vitest';
import { fakeAuth } from '../../../../test/helpers/index.ts';
import { KIOSK_ALLOWED_ENDPOINTS } from '../../../shared/contracts/scan-kiosk-api.ts';
import { createApp } from '../../app.ts';
import { run } from '../../platform/db.ts';
import { pairKiosk } from '../kiosk/lookup-test-fixtures.ts';
import { createScannerStore } from './auth-store.ts';
import type { ScannerRow } from './repo-device.ts';
import { bindingEnd, bindingExpired } from './staff-binding.ts';
import { ORIGIN, type ScanKit, setupScanKit } from './test-kit.ts';

let kit: ScanKit;
let app: ReturnType<typeof createApp>;
let templateId: string;
const norm = (path: string) => path.replace(/\{[^}]+\}/g, '{}');
const allowed = new Set(KIOSK_ALLOWED_ENDPOINTS.map((e) => `${e.method} ${norm(e.path)}`));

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
  app.request(
    `${ORIGIN}/api/v1/scan${path}`,
    {
      method,
      headers: { ...headers, 'content-type': 'application/json' },
      ...(method === 'GET' || method === 'DELETE' ? {} : { body: JSON.stringify(body ?? {}) }),
    },
    kit.env,
  );
const codeOf = async (res: Response) =>
  ((await res.json().catch(() => ({}))) as { code?: string }).code;

async function boundKiosk(kioskSettings = {}, role: 'manager' | 'desk' = 'manager') {
  const staff = await kit.staff(role);
  return pairKiosk(kit, templateId, kioskSettings, {
    staffId: staff.id,
    settings: { staffSignIn: true },
  });
}

describe('the kiosk gate: default deny', () => {
  it('denies every route of the router that the allow-list does not name', async () => {
    const k = await boundKiosk();
    const seen: string[] = [];
    for (const r of app.routes) {
      if (r.method === 'ALL' || !/^\/api\/v1\/scan(?:\/|$)/.test(r.path)) continue;
      // me/access is a person's session route outside the scanner guard: a kiosk token gets 401.
      if (/^\/api\/v1\/scan\/(?:pair|unpair|me\/access)/.test(r.path)) continue;
      const route = r.path.replace('/api/v1', '').replace(/:([A-Za-z]+)(?:\{[^}]*\})?/g, '{$1}');
      const key = `${r.method} ${norm(route)}`;
      if (seen.includes(key)) continue;
      seen.push(key);
      const res = await send(
        r.method,
        route.replace('/scan', '').replace(/\{[^}]+\}/g, 'x'),
        k.headers,
      );
      const code = await codeOf(res);
      // The one route outside the list: a device switched from Scanner drains its queue here (batch-kiosk-drain.test.ts).
      if (key === 'POST /scan/batch') expect([key, code]).not.toEqual([key, 'KIOSK_NOT_ALLOWED']);
      else if (allowed.has(key)) expect([key, code]).not.toEqual([key, 'KIOSK_NOT_ALLOWED']);
      else expect([key, res.status, code]).toEqual([key, 403, 'KIOSK_NOT_ALLOWED']);
    }
    expect(seen).toContain('GET /scan/help');
    expect(seen).toContain('GET /scan/screen/art/{}');
    expect(seen.length).toBeGreaterThan(30);
  });

  it('refuses help list, claim, release, resolve, devices, actions, approvers and staff lookup, even with a Manager signed in', async () => {
    const k = await boundKiosk();
    for (const [method, path] of [
      ['GET', '/help'],
      ['POST', '/help/x/claim'],
      ['POST', '/help/x/release'],
      ['POST', '/help/x/resolve'],
      ['GET', '/devices'],
      ['POST', '/devices/x/pause'],
      ['POST', '/actions'],
      ['GET', '/approvers'],
      ['POST', '/lookup'],
    ] as const) {
      const res = await send(method, path, k.headers);
      expect([path, res.status, await codeOf(res)]).toEqual([path, 403, 'KIOSK_NOT_ALLOWED']);
    }
  });

  it('answers the staff routes of a kiosk, and the signed-in role stays off the guest routes', async () => {
    const k = await boundKiosk();
    const out = await send('DELETE', '/staff', k.headers);
    expect([out.status, await codeOf(out)]).toEqual([200, undefined]);
    const guest = await boundKiosk();
    const res = await send('POST', '/kiosk/staff/lookup', guest.headers, { q: 'an' });
    expect(await codeOf(res)).not.toBe('KIOSK_NOT_ALLOWED');
  });
});

describe('the kiosk gate: switched device', () => {
  it('answers a screen that still claims its old type with 409 DEVICE_TYPE_CHANGED, not 403', async () => {
    const k = await boundKiosk();
    const res = await send('POST', '/actions', { ...k.headers, 'x-scan-type': 'customer' }, {});
    expect([res.status, await codeOf(res)]).toEqual([409, 'DEVICE_TYPE_CHANGED']);
  });

  it('lets a device that claims kiosk reach the kiosk gate', async () => {
    const k = await boundKiosk();
    const res = await send('POST', '/actions', { ...k.headers, 'x-scan-type': 'kiosk' }, {});
    expect(await codeOf(res)).toBe('KIOSK_NOT_ALLOWED');
  });
});

describe('the kiosk gate: network lock', () => {
  it('refuses outside the range before any allowed route, and answers inside it', async () => {
    const k = await pairKiosk(kit, templateId, { network: { cidrs: ['203.0.113.0/24'] } });
    const out = { ...k.headers, 'cf-connecting-ip': '198.51.100.7' };
    const inside = { ...k.headers, 'cf-connecting-ip': '203.0.113.9' };
    for (const [method, path] of [
      ['POST', '/kiosk/lookup'],
      ['GET', '/devices'],
    ] as const) {
      const res = await send(method, path, out, { kind: 'email', value: 'a@example.com' });
      expect([path, res.status, await codeOf(res)]).toEqual([path, 403, 'KIOSK_NETWORK']);
    }
    const ok = await send('POST', '/kiosk/lookup', inside, {
      kind: 'email',
      value: 'a@example.com',
    });
    expect(ok.status).toBe(200);
    expect(await codeOf(await send('GET', '/devices', inside))).toBe('KIOSK_NOT_ALLOWED');
  });

  it('answers the network refusal before a mismatched type claim', async () => {
    const k = await pairKiosk(kit, templateId, { network: { cidrs: ['203.0.113.0/24'] } });
    const out = { ...k.headers, 'cf-connecting-ip': '198.51.100.7', 'x-scan-type': 'customer' };
    expect(await codeOf(await send('POST', '/kiosk/lookup', out, {}))).toBe('KIOSK_NETWORK');
    const inside = { ...k.headers, 'cf-connecting-ip': '203.0.113.9', 'x-scan-type': 'customer' };
    expect(await codeOf(await send('POST', '/kiosk/lookup', inside, {}))).toBe(
      'DEVICE_TYPE_CHANGED',
    );
  });

  it('refuses an unreadable address when a list is set, and has no lock with none', async () => {
    const locked = await pairKiosk(kit, templateId, { network: { cidrs: ['203.0.113.0/24'] } });
    expect(await codeOf(await send('GET', '/devices', locked.headers))).toBe('KIOSK_NETWORK');
    const open = await pairKiosk(kit, templateId);
    expect(await codeOf(await send('GET', '/devices', open.headers))).toBe('KIOSK_NOT_ALLOWED');
  });
});

describe('the kiosk gate: paused', () => {
  it('refuses scan paths while paused and still answers the staff routes', async () => {
    const k = await pairKiosk(kit, templateId);
    await run(kit.env.DB, 'UPDATE scanners SET paused_at = ? WHERE id = ?', [
      kit.clock.now(),
      k.id,
    ]);
    for (const path of ['/kiosk/lookup', '/kiosk/confirm', '/help']) {
      const res = await send('POST', path, k.headers);
      expect([path, res.status, await codeOf(res)]).toEqual([path, 409, 'KIOSK_PAUSED']);
    }
    expect(await codeOf(await send('DELETE', '/staff', k.headers))).not.toBe('KIOSK_PAUSED');
    await run(kit.env.DB, 'UPDATE scanners SET paused_at = NULL WHERE id = ?', [k.id]);
    expect(await codeOf(await send('POST', '/kiosk/lookup', k.headers))).not.toBe('KIOSK_PAUSED');
  });
});

describe('kiosk staff sessions', () => {
  const row = (deviceRole: ScannerRow['deviceRole'], over: Partial<ScannerRow> = {}) =>
    ({
      deviceRole,
      staffSince: 1_000_000,
      staffSeenAt: 1_000_000,
      staffUntil: null,
      ...over,
    }) as ScannerRow;

  it('ends a kiosk binding after 60 s idle or 5 minutes, and others after 15 minutes and 12 hours', () => {
    const since = 1_000_000;
    expect(bindingExpired(row('kiosk'), since + 60_000)).toBe(false);
    expect(bindingExpired(row('kiosk'), since + 60_001)).toBe(true);
    expect(bindingExpired(row('scan'), since + 60_001)).toBe(false);
    const busy = row('kiosk', { staffSeenAt: since + 290_000 });
    expect(bindingExpired(busy, since + 300_000)).toBe(false);
    expect(bindingExpired(busy, since + 300_001)).toBe(true);
    expect(bindingEnd(row('kiosk', { staffUntil: since + 3_600_000 }))).toBe(since + 300_000);
    expect(bindingEnd(row('scan'))).toBe(since + 12 * 3_600_000);
  });

  it('drops a kiosk Manager after 60 s idle', async () => {
    const k = await boundKiosk();
    kit.clock.advance(61_000);
    const res = await send('POST', '/kiosk/staff/lookup', k.headers, { q: 'an' });
    expect(await codeOf(res)).toBe('STAFF_REQUIRED');
  });
});

describe('other devices are unchanged', () => {
  it('keeps SCREEN_ONLY and the staff device paths', async () => {
    const screen = await kit.scanner({ kind: 'display', deviceRole: 'customer' });
    expect(await codeOf(await send('GET', '/devices', screen.headers))).toBe('SCREEN_ONLY');
    const staff = await kit.staff('manager');
    const scan = await kit.scanner({ staffId: staff.id, settings: { staffSignIn: true } });
    const res = await send('GET', '/help', scan.headers);
    expect(await codeOf(res)).toBeUndefined();
    expect(res.status).toBe(200);
  });
});
