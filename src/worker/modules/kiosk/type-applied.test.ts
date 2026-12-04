import { beforeEach, describe, expect, it } from 'vitest';
import { fakeAuth } from '../../../../test/helpers/index.ts';
import type { DeviceType } from '../../../shared/scan-roles.ts';
import { createApp } from '../../app.ts';
import { first, run } from '../../platform/db.ts';
import { createScannerStore } from '../scan/auth-store.ts';
import { ORIGIN, type ScanKit, setupScanKit } from '../scan/test-kit.ts';
import { pairKiosk } from './lookup-test-fixtures.ts';

let kit: ScanKit;
let app: ReturnType<typeof createApp>;
let k: Awaited<ReturnType<typeof pairKiosk>>;

let CHANGE = '';
beforeEach(async () => {
  kit = await setupScanKit();
  const fake = fakeAuth(ORIGIN);
  fake.bindSessions(kit.env.DB, kit.clock);
  app = createApp({
    stores: { ...fake.stores, scanners: createScannerStore(kit.env, kit.clock) },
    clock: kit.clock,
  });
  await run(kit.env.DB, 'DROP TRIGGER IF EXISTS scanner_type_changes_tenant');
  const templateId = await kit.scanTemplate('Gym', {
    actions: [{ id: 'enter', label: 'Check in', kind: 'check_in' }],
  });
  k = await pairKiosk(kit, templateId);
  CHANGE = `chg-${k.id}`;
  await run(
    kit.env.DB,
    `INSERT INTO scanner_type_changes (id, org_id, mode, scanner_id, session_id, from_type, to_type, epoch_before, contact_before, at)
     VALUES (?, ?, 'live', ?, 's', 'scanner', 'kiosk', 3, NULL, ?)`,
    [CHANGE, kit.org.id, k.id, kit.clock.now()],
  );
});

const post = (path: string, body: unknown) =>
  Promise.resolve(
    app.request(
      `${ORIGIN}/api/v1/scan${path}`,
      {
        method: 'POST',
        headers: { ...k.headers, 'content-type': 'application/json' },
        body: JSON.stringify(body),
      },
      kit.env,
      {
        waitUntil: () => undefined,
        passThroughOnException: () => undefined,
      } as unknown as ExecutionContext,
    ),
  );
const beat = (applied: unknown) =>
  post('/kiosk/heartbeat', { screen: 'home', camera: 'available', applied });
const caps = {
  width: 1024,
  height: 768,
  touch: true,
  camera: 'available',
  keyboard: false,
  nativeBarcode: false,
  surfaces: ['phone'],
  preferred: 'phone',
};
const device = async (applied: unknown) => {
  const r = await post('/device', { capabilities: caps, applied });
  expect(r.status, await r.clone().text()).toBe(200);
  return r;
};
const row = () =>
  first<Record<string, unknown>>(
    kit.env.DB,
    'SELECT applied_at, applied_ok, applied_reason, fallback FROM scanner_type_changes WHERE id = ?',
    [CHANGE],
  );
const a = (over: Record<string, unknown> = {}) => ({
  type: 'kiosk' as DeviceType,
  configEpoch: 4,
  ok: true,
  ...over,
});

describe.each([
  ['heartbeat', beat],
  ['POST /scan/device', device],
])('applied through %s', (_n, send) => {
  it('stores ok', async () => {
    await send(a());
    expect(await row()).toMatchObject({ applied_at: kit.clock.now(), applied_ok: 1 });
  });
  it('stores a failure with its reason', async () => {
    await send(a({ ok: false, reason: 'unsupported' }));
    expect(await row()).toMatchObject({ applied_ok: 0, applied_reason: 'unsupported' });
  });
  it('ignores a stale epoch and another type', async () => {
    await send(a({ configEpoch: 3 }));
    await send(a({ type: 'customer' }));
    expect(await row()).toMatchObject({ applied_at: null, applied_ok: null });
  });
  it('counts a narrow operator as applied and keeps the first answer', async () => {
    await send({
      type: 'operator',
      configEpoch: 4,
      ok: true,
      fallback: 'scanner',
      reason: 'operator-too-small',
    });
    expect(await row()).toMatchObject({ applied_ok: null });
    await run(kit.env.DB, "UPDATE scanner_type_changes SET to_type = 'operator' WHERE id = ?", [
      CHANGE,
    ]);
    await send({
      type: 'operator',
      configEpoch: 4,
      ok: true,
      fallback: 'scanner',
      reason: 'operator-too-small',
    });
    kit.clock.advance(1000);
    await send({ type: 'operator', configEpoch: 5, ok: false, reason: 'error' });
    expect(await row()).toMatchObject({
      applied_ok: 1,
      fallback: 'scanner',
      applied_reason: 'operator-too-small',
    });
  });
});
