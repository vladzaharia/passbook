import { beforeEach, describe, expect, it } from 'vitest';
import { fakeAuth } from '../../../../test/helpers/index.ts';
import { KIOSK_ALLOWED_ENDPOINTS } from '../../../shared/contracts/scan-kiosk-api.ts';
import { createApp } from '../../app.ts';
import { run } from '../../platform/db.ts';
import { pairKiosk } from '../kiosk/lookup-test-fixtures.ts';
import { createScannerStore } from './auth-store.ts';
import { ORIGIN, type ScanKit, setupScanKit } from './test-kit.ts';

let kit: ScanKit;
let app: ReturnType<typeof createApp>;

beforeEach(async () => {
  kit = await setupScanKit();
  const fake = fakeAuth(ORIGIN);
  fake.bindSessions(kit.env.DB, kit.clock);
  app = createApp({
    stores: { ...fake.stores, scanners: createScannerStore(kit.env, kit.clock) },
    clock: kit.clock,
  });
});

const routePattern = (path: string) =>
  path.replace('/api/v1', '').replace(/:([A-Za-z]+)(?:\{[^}]*\})?/g, '{$1}');

const keys = (which: 'refuse' | 'answer') =>
  KIOSK_ALLOWED_ENDPOINTS.filter((e) => e.paused === which)
    .map((e) => `${e.method} ${e.path}`)
    .sort();

describe('the kiosk allow-list, classified by hand', () => {
  it('names every refused and every answered endpoint', () => {
    expect(keys('refuse')).toEqual([
      'GET /scan/kiosk/hosts',
      'GET /scan/kiosk/roster',
      'POST /scan',
      'POST /scan/help',
      'POST /scan/kiosk/approve',
      'POST /scan/kiosk/approve/pin',
      'POST /scan/kiosk/batch',
      'POST /scan/kiosk/code',
      'POST /scan/kiosk/confirm',
      'POST /scan/kiosk/lookup',
      'POST /scan/kiosk/staff/profile-attempt/action',
      'POST /scan/kiosk/staff/profile-desk/admit',
      'POST /scan/kiosk/staff/profile-desk/cancel',
      'POST /scan/kiosk/staff/profile-desk/card-only/outcome',
      'POST /scan/kiosk/staff/profile-desk/card-only/preview',
      'POST /scan/kiosk/staff/profile-desk/card-only/save',
      'POST /scan/kiosk/staff/profile-desk/card-only/view',
      'POST /scan/kiosk/staff/profile-desk/challenge',
      'POST /scan/kiosk/staff/profile-desk/challenge/cancel',
      'POST /scan/kiosk/staff/profile-desk/open',
      'POST /scan/kiosk/staff/profile-desk/resolve',
      'POST /scan/kiosk/staff/profile-presentations',
      'POST /scan/kiosk/staff/profile-presentations/cancel',
      'POST /scan/kiosk/staff/profile-presentations/intent',
      'POST /scan/kiosk/staff/profile-presentations/status',
      'POST /scan/kiosk/walk-in',
      'POST /scan/profile-checks',
      'POST /scan/profile-checks/{id}/customer',
    ]);
    expect(keys('answer')).toEqual([
      'DELETE /scan/staff',
      'GET /scan/device/type',
      'GET /scan/help/{id}',
      'GET /scan/kiosk/config',
      'GET /scan/kiosk/live',
      'POST /scan/device',
      'POST /scan/help/{id}/cancel',
      'POST /scan/kiosk/handoff/{id}/revoke',
      'POST /scan/kiosk/heartbeat',
      'POST /scan/kiosk/staff/admit',
      'POST /scan/kiosk/staff/exit',
      'POST /scan/kiosk/staff/lookup',
      'POST /scan/kiosk/staff/pause',
      'POST /scan/kiosk/staff/resume',
      'POST /scan/staff',
      'POST /scan/staff/badge',
      'POST /scan/staff/badge/pin',
    ]);
  });
});

describe('a paused kiosk, on every registered allow-listed route', () => {
  it('refuses or answers as the entry says', async () => {
    const templateId = await kit.scanTemplate('Gym', {
      actions: [{ id: 'enter', label: 'Check in', kind: 'check_in' }],
    });
    const k = await pairKiosk(kit, templateId);
    await run(kit.env.DB, 'UPDATE scanners SET paused_at = ? WHERE id = ?', [
      kit.clock.now(),
      k.id,
    ]);
    const registered = new Set(app.routes.map((r) => `${r.method} ${routePattern(r.path)}`));
    const walked: string[] = [];
    for (const e of KIOSK_ALLOWED_ENDPOINTS) {
      if (!registered.has(`${e.method} ${e.path}`)) continue;
      const res = await app.request(
        `${ORIGIN}/api/v1${e.path.replace(/\{[^}]+\}/g, 'x')}`,
        {
          method: e.method,
          headers: { ...k.headers, 'content-type': 'application/json' },
          ...(e.method === 'GET' || e.method === 'DELETE' ? {} : { body: '{}' }),
        },
        kit.env,
      );
      const code = ((await res.json().catch(() => ({}))) as { code?: string }).code;
      const paused = res.status === 409 && code === 'KIOSK_PAUSED';
      expect([`${e.method} ${e.path}`, paused]).toEqual([
        `${e.method} ${e.path}`,
        e.paused === 'refuse',
      ]);
      walked.push(`${e.method} ${e.path}`);
    }
    // The registered guest routes that look up, issue or raise help are walked and refused.
    for (const key of [
      'POST /scan',
      'POST /scan/kiosk/lookup',
      'POST /scan/kiosk/code',
      'POST /scan/kiosk/confirm',
      'POST /scan/help',
      'GET /scan/kiosk/config',
      'POST /scan/kiosk/heartbeat',
    ])
      expect(walked).toContain(key);
  });
});
