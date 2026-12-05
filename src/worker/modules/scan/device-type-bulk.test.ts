import { beforeAll, describe, expect, it } from 'vitest';
import { expectProblem } from '../../../../test/helpers/denial.ts';
import { all, first, run } from '../../platform/db.ts';
import { withTrace } from './action-approval-budget-fixture.ts';
import { HISTORY, kioskBody, typeSwitchFixture } from './device-type-switch-test-fixtures.ts';

const t = typeSwitchFixture();
const { fx, stored, deviceAs, setPlan } = t;
beforeAll(() => t.setup('Bulk'));
const db = () => fx.kit.env.DB;
const bulkPath = () => `/scanning-sessions/${t.sessionId}/devices/type`;
const bulk = (body: object, headers?: Record<string, string>) =>
  fx.call('POST', bulkPath(), body, headers);
const NO_INPUT = JSON.stringify({
  width: 1024,
  height: 768,
  touch: true,
  camera: 'unavailable',
  keyboard: false,
  nativeBarcode: false,
  surfaces: ['phone'],
  preferred: 'phone',
});
const setCaps = (id: string, caps: string) =>
  run(db(), 'UPDATE scanning_devices SET capabilities = ? WHERE scanner_id = ?', [caps, id]);
const history = (ids: string[]) =>
  all<{ scanner_id: string }>(
    db(),
    `SELECT scanner_id FROM ${HISTORY} WHERE scanner_id IN (SELECT value FROM json_each(?))`,
    [JSON.stringify(ids)],
  );
const audits = (ids: string[]) =>
  all<{ target_id: string }>(
    db(),
    `SELECT target_id FROM audit_log WHERE action = 'scanning.device_type_change'
       AND target_id IN (SELECT value FROM json_each(?))`,
    [JSON.stringify(ids)],
  );
type Out = {
  dryRun: boolean;
  devices: { id: string; refusal: { code: string } | null; warnings: { code: string }[] }[];
};

describe('POST /scanning-sessions/{id}/devices/type', () => {
  it('switches every device, with one history row and one audit entry each', async () => {
    const ids = [
      await deviceAs('scanner', 'bulk-a'),
      await deviceAs('scanner', 'bulk-b'),
      await deviceAs('customer', 'bulk-c'),
    ];
    const auditsBefore = (await audits(ids)).length;
    const res = await bulk({ deviceIds: ids, type: 'operator' });
    expect(res.status, await res.clone().text()).toBe(200);
    const out = (await res.json()) as Out;
    expect(out.dryRun).toBe(false);
    expect(out.devices.map((d) => d.id).sort()).toEqual([...ids].sort());
    for (const id of ids) expect((await stored(id))?.surface).toBe('operator');
    expect((await history(ids)).length).toBeGreaterThanOrEqual(3);
    const after = await audits(ids);
    expect(after.length - auditsBefore).toBe(ids.length);
    expect(new Set(after.map((a) => a.target_id)).size).toBe(ids.length);
  });

  it('a replay with the same key returns the first result and audits once', async () => {
    const ids = [await deviceAs('scanner', 'idem-a'), await deviceAs('scanner', 'idem-b')];
    const headers = { ...fx.fake.admin(), 'idempotency-key': 'bulk-replay-1' };
    const first = await bulk({ deviceIds: ids, type: 'operator' }, headers);
    expect(first.status).toBe(200);
    const again = await bulk({ deviceIds: ids, type: 'operator' }, headers);
    expect(again.status).toBe(200);
    expect(again.headers.get('idempotent-replayed')).toBe('true');
    expect(await audits(ids)).toHaveLength(2);
  });

  it('a dry run lists each device’s refusal and warnings and writes nothing', async () => {
    const ok = await deviceAs('scanner', 'dry-ok');
    const blind = await deviceAs('scanner', 'dry-blind');
    await setCaps(blind, NO_INPUT);
    const before = (await history([ok, blind])).length;
    const res = await bulk({ deviceIds: [ok, blind], type: 'kiosk', dryRun: true });
    expect(res.status, await res.clone().text()).toBe(200);
    const out = (await res.json()) as Out;
    expect(out.dryRun).toBe(true);
    const by = new Map(out.devices.map((d) => [d.id, d]));
    expect(by.get(blind)?.refusal?.code).toBe('DEVICE_TYPE_UNSUPPORTED');
    expect(by.get(ok)?.refusal?.code).toBe('KIOSK_SETTINGS_REQUIRED');
    expect(by.get(ok)?.warnings.map((w) => w.code)).toContain('kiosk-settings-required');
    expect((await stored(ok))?.surface).toBe('phone');
    expect((await history([ok, blind])).length).toBe(before);
  });

  it('one refused device refuses the batch, names it, and changes nothing', async () => {
    const good = await deviceAs('scanner', 'mix-good');
    const blind = await deviceAs('scanner', 'mix-blind');
    await setCaps(blind, NO_INPUT);
    const res = await bulk({ deviceIds: [good, blind], type: 'kiosk', kiosk: kioskBody });
    expect(res.status).toBe(422);
    const body = (await res.json()) as { code: string; devices: { id: string; code: string }[] };
    expect(body.devices).toEqual([{ id: blind, code: 'DEVICE_TYPE_UNSUPPORTED' }]);
    expect((await stored(good))?.surface).toBe('phone');
    expect(await audits([good, blind])).toHaveLength(0);
  });

  it('a plan lacking the type refuses the batch with the plan code', async () => {
    const ids = [await deviceAs('scanner', 'plan-a'), await deviceAs('scanner', 'plan-b')];
    await setPlan('starter');
    const res = await bulk({ deviceIds: ids, type: 'customer' });
    await setPlan('business');
    expect(res.status).toBe(403);
    const body = (await res.json()) as { code: string; devices: { code: string }[] };
    expect(body.code).toBe('FEATURE_NOT_INCLUDED');
    expect(body.devices).toHaveLength(2);
    for (const id of ids) expect((await stored(id))?.surface).toBe('phone');
  });

  it('a device that changes between the read and the write refuses the whole batch', async () => {
    const ids = [await deviceAs('scanner', 'race-a'), await deviceAs('scanner', 'race-b')];
    let raced = false;
    const { result } = await withTrace(
      fx.kit,
      {
        before: async (batch) => {
          if (raced || !batch.some(({ sql }) => sql.includes(HISTORY))) return;
          raced = true;
          await run(db(), 'UPDATE scanners SET config_epoch = config_epoch + 1 WHERE id = ?', [
            ids[1] ?? '',
          ]);
        },
      },
      () => bulk({ deviceIds: ids, type: 'operator' }),
    );
    expect(raced).toBe(true);
    await expectProblem(result, 409, 'SCANNING_DEVICE_CHANGED');
    for (const id of ids) expect((await stored(id))?.surface).toBe('phone');
    expect(await audits(ids)).toHaveLength(0);
  });

  it('a sign-in without a fresh step-up is refused', async () => {
    const ids = [await deviceAs('scanner', 'step-up')];
    const headers = fx.fake.session({
      userId: 'admin-1',
      roles: ['admin', 'user'],
      authTime: fx.kit.clock.now() - 3_600_000,
    });
    await expectProblem(
      await bulk({ deviceIds: ids, type: 'operator' }, headers),
      403,
      'STEP_UP_REQUIRED',
    );
    expect((await stored(ids[0] ?? ''))?.surface).toBe('phone');
  });

  it('an unknown device and another session’s device are the same 404 and change nothing', async () => {
    const mine = await deviceAs('scanner', 'mine');
    const other = typeSwitchFixture();
    await other.setup('Other org');
    const foreign = await other.deviceAs('scanner', 'foreign');
    const a = await bulk({ deviceIds: [mine, foreign], type: 'operator' });
    const b = await bulk({ deviceIds: [mine, 'no-such-device'], type: 'operator' });
    await expectProblem(a, 404, 'SCANNING_DEVICE_NOT_FOUND');
    expect(a.status).toBe(b.status);
    const strip = (j: Record<string, unknown>) => ({ ...j, requestId: undefined });
    expect(strip((await a.json()) as never)).toEqual(strip((await b.json()) as never));
    expect((await stored(mine))?.surface).toBe('phone');
  });

  it('takes 50 devices in one grant and refuses 51', async () => {
    const big = typeSwitchFixture();
    await big.setup('Big');
    const ids: string[] = [];
    for (let i = 0; i < 50; i++) ids.push((await big.fx.device(big.sessionId, `cap-${i}`)).id);
    const path = `/scanning-sessions/${big.sessionId}/devices/type`;
    const res = await big.fx.call('POST', path, { deviceIds: ids, type: 'operator' });
    expect(res.status, await res.clone().text()).toBe(200);
    const rows = await all<{ target_id: string }>(
      big.fx.kit.env.DB,
      `SELECT target_id FROM audit_log WHERE action = 'scanning.device_type_change'
         AND target_id IN (SELECT value FROM json_each(?))`,
      [JSON.stringify(ids)],
    );
    expect(rows.length).toBe(50);
    const over = await big.fx.call('POST', path, {
      deviceIds: [...ids, 'extra-device'],
      type: 'scanner',
    });
    await expectProblem(over, 422, 'VALIDATION');
  });
});

describe('the network lock across a bulk device type switch', () => {
  const LAN = ['203.0.113.0/24'];
  const setSettings = (id: string, settings: object) =>
    run(db(), 'UPDATE scanners SET settings = ? WHERE id = ?', [JSON.stringify(settings), id]);
  const settingsOf = async (id: string) =>
    JSON.parse(
      (await first<{ settings: string }>(db(), 'SELECT settings FROM scanners WHERE id = ?', [id]))
        ?.settings ?? '{}',
    ) as { network?: { cidrs: string[] }; kiosk?: { network: { cidrs: string[] } } };

  it('refuses a real run and a dry run for a device with an unreadable screen list', async () => {
    const bad = await deviceAs('monitor', 'bulk-lock-bad');
    await setSettings(bad, { network: { cidrs: 'nope' } });
    const res = await bulk({ deviceIds: [bad], type: 'kiosk', kiosk: kioskBody });
    expect(res.status).toBe(422);
    const body = (await res.json()) as { code: string; devices: { id: string; code: string }[] };
    expect(body.code).toBe('SCREEN_SETTINGS_INVALID');
    expect(body.devices).toEqual([{ id: bad, code: 'SCREEN_SETTINGS_INVALID' }]);
    expect((await settingsOf(bad)).kiosk).toBeUndefined();
    const dry = await bulk({ deviceIds: [bad], type: 'kiosk', kiosk: kioskBody, dryRun: true });
    expect(dry.status).toBe(200);
    const out = (await dry.json()) as Out;
    expect(out.devices[0]?.refusal?.code).toBe('SCREEN_SETTINGS_INVALID');
  });

  it('carries a screen list to a kiosk and a kiosk list to a screen; a dry run writes nothing', async () => {
    const screen = await deviceAs('monitor', 'bulk-lock-screen');
    const kiosk = await deviceAs('kiosk', 'bulk-lock-kiosk');
    await setSettings(screen, {
      network: { cidrs: LAN },
      kiosk: { ...kioskBody, network: { cidrs: [] } },
    });
    await setSettings(kiosk, { kiosk: { ...kioskBody, network: { cidrs: LAN } } });
    const dry = await bulk({ deviceIds: [screen], type: 'kiosk', dryRun: true });
    expect(dry.status).toBe(200);
    expect(((await dry.json()) as Out).devices[0]?.refusal).toBeNull();
    expect((await settingsOf(screen)).kiosk?.network).toEqual({ cidrs: [] });
    const dryBack = await bulk({ deviceIds: [kiosk], type: 'monitor', dryRun: true });
    expect(dryBack.status).toBe(200);
    expect((await settingsOf(kiosk)).network).toBeUndefined();
    const toKiosk = await bulk({ deviceIds: [screen], type: 'kiosk' });
    expect(toKiosk.status, await toKiosk.clone().text()).toBe(200);
    expect((await settingsOf(screen)).kiosk?.network).toEqual({ cidrs: LAN });
    const toScreen = await bulk({ deviceIds: [kiosk], type: 'monitor' });
    expect(toScreen.status, await toScreen.clone().text()).toBe(200);
    expect((await settingsOf(kiosk)).network).toEqual({ cidrs: LAN });
  });
});
