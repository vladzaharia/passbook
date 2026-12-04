import { beforeAll, describe, expect, it } from 'vitest';
import { expectProblem } from '../../../../test/helpers/denial.ts';
import type { DeviceType } from '../../../shared/scan-roles.ts';
import { typeSwitchFixture } from './device-type-switch-test-fixtures.ts';

const t = typeSwitchFixture();
const { fx, deviceAs, setPlan, path } = t;
beforeAll(() => t.setup('Fields'));

interface Fields {
  id: string;
  type: DeviceType;
  view: { type: DeviceType; suspended?: { key: string } };
  allowedTypes: { type: DeviceType; allowed: boolean; reason?: string }[];
  typeStatus: { state: string } | null;
}
const listed = async (id: string): Promise<Fields> => {
  const detail = (await (await fx.call('GET', `/scanning-sessions/${t.sessionId}`)).json()) as {
    devices: Fields[];
  };
  const found = detail.devices.find((d) => d.id === id);
  if (!found) throw new Error('device not listed');
  return found;
};

describe('device type fields', () => {
  it('every device carries type, view, allowedTypes and typeStatus', async () => {
    const id = await deviceAs('scanner', 'plain');
    const d = await listed(id);
    expect(d.type).toBe('scanner');
    expect(d.view).toEqual({ type: 'scanner' });
    expect(d.allowedTypes.map((o) => o.type)).toEqual([
      'scanner',
      'operator',
      'customer',
      'kiosk',
      'monitor',
    ]);
    expect(d.typeStatus).toBeNull();
  });

  it('a switch shows its pending status', async () => {
    const id = await deviceAs('operator', 'status');
    expect((await listed(id)).typeStatus).toMatchObject({ state: 'pending' });
  });

  it.each([
    ['operator', 'scanner', false],
    ['customer', 'customer', true],
    ['kiosk', 'kiosk', true],
  ] as const)('a lapsed plan shows %s as %s, never higher', async (type, shows, suspended) => {
    const id = await deviceAs(type, `lapse-${type}`);
    await setPlan('starter');
    const d = await listed(id);
    await setPlan('business');
    expect(d.type).toBe(type);
    expect(d.view.type).toBe(shows);
    expect(d.view.suspended !== undefined).toBe(true);
    expect(suspended || d.view.type === 'scanner').toBe(true);
    expect(d.allowedTypes.find((o) => o.type === type)).toMatchObject({
      allowed: false,
      reason: 'plan',
    });
  });

  it('an upgrade restores the view', async () => {
    const id = await deviceAs('operator', 'restore');
    await setPlan('starter');
    expect((await listed(id)).view.type).toBe('scanner');
    await setPlan('business');
    expect((await listed(id)).view).toEqual({ type: 'operator' });
  });

  it('a scanner and a monitor are never suspended', async () => {
    const id = await deviceAs('monitor', 'monitor');
    await setPlan('starter');
    const d = await listed(id);
    await setPlan('business');
    expect(d.view).toEqual({ type: 'monitor' });
  });

  it('an Operator whose plan lapsed cannot re-save its layout', async () => {
    const id = await deviceAs('operator', 'no-grandfather');
    await setPlan('starter');
    const res = await fx.call('PATCH', path(id), { surface: 'operator' });
    await setPlan('business');
    await expectProblem(res, 403, 'FEATURE_NOT_INCLUDED');
  });

  it('a PATCH that would change the type is refused toward the type route', async () => {
    const id = await deviceAs('scanner', 'patch-up');
    const up = await fx.call('PATCH', path(id), { surface: 'operator' });
    await expectProblem(up, 422, 'DEVICE_KIND_FIXED');
    const op = await deviceAs('operator', 'patch-down');
    const down = await fx.call('PATCH', path(op), { surface: 'phone' });
    await expectProblem(down, 422, 'DEVICE_KIND_FIXED');
    expect((await listed(op)).type).toBe('operator');
  });

  it('a PATCH that keeps the type still works', async () => {
    const id = await deviceAs('scanner', 'patch-same');
    const res = await fx.call('PATCH', path(id), { surface: 'phone', name: 'Renamed' });
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ type: 'scanner', name: 'Renamed' });
  });

  it('a plan list and switch history reach a staff device but not a customer screen or monitor', async () => {
    const read = async (surface: string, name: string) => {
      const made = await fx.device(t.sessionId, name, surface);
      const headers = await fx.pair(made.pairing?.code ?? '');
      const res = await fx.call('GET', '/scan/session', undefined, headers);
      return ((await res.json()) as { workspace: { device: Record<string, unknown> } }).workspace
        .device;
    };
    const staff = await read('phone', 'ws-staff');
    expect(staff.allowedTypes).toBeDefined();
    expect(staff.type).toBe('scanner');
    for (const surface of ['customer', 'desk']) {
      const d = await read(surface, `ws-${surface}`);
      expect(d.allowedTypes).toBeUndefined();
      expect(d.typeStatus).toBeUndefined();
      expect(d.view).toBeDefined();
    }
  });

  it('creating a device with the Console layout is accepted', async () => {
    const made = await fx.device(t.sessionId, 'created-operator', 'operator');
    expect((await listed(made.id)).type).toBe('operator');
  });

  it('a Scanner under a lapsed plan still shows Scanner', async () => {
    const id = await deviceAs('scanner', 'lapse-scanner');
    await setPlan('starter');
    const d = await listed(id);
    await setPlan('business');
    expect(d.view).toEqual({ type: 'scanner' });
  });
});
