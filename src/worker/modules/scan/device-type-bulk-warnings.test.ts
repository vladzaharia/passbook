import { beforeAll, describe, expect, it } from 'vitest';
import { run } from '../../platform/db.ts';
import type { Prepared } from './device-type-prepare.ts';
import { kioskBody, typeSwitchFixture } from './device-type-switch-test-fixtures.ts';
import { switchWarnings } from './device-type-warnings.ts';

const t = typeSwitchFixture();
const { fx, deviceAs } = t;
beforeAll(() => t.setup('Warnings'));
const db = () => fx.kit.env.DB;
const WEB = {
  width: 1024,
  height: 768,
  touch: true,
  camera: 'available',
  keyboard: false,
  nativeBarcode: false,
  surfaces: ['phone'],
  preferred: 'phone',
};
const caps = (id: string, c: object) =>
  run(db(), 'UPDATE scanning_devices SET capabilities = ? WHERE scanner_id = ?', [
    JSON.stringify(c),
    id,
  ]);
type Out = { devices: { id: string; warnings: { code: string }[] }[] };
const dry = async (id: string, body: object) => {
  const res = await fx.call('POST', `/scanning-sessions/${t.sessionId}/devices/type`, {
    deviceIds: [id],
    dryRun: true,
    ...body,
  });
  expect(res.status, await res.clone().text()).toBe(200);
  return ((await res.json()) as Out).devices.flatMap((d) => d.warnings.map((w) => w.code));
};

describe('the dry run’s warnings, per code', () => {
  it('network-outside: a kiosk range that excludes the network the device last called from', async () => {
    const id = await deviceAs('scanner', 'w-net');
    await caps(id, WEB);
    await run(db(), 'UPDATE scanners SET last_ip_prefix = ? WHERE id = ?', ['10.9.8', id]);
    const outside = { ...kioskBody, network: { cidrs: ['192.0.2.0/24'] } };
    const inside = { ...kioskBody, network: { cidrs: ['10.9.8.0/24'] } };
    expect(await dry(id, { type: 'kiosk', kiosk: outside })).toContain('network-outside');
    expect(await dry(id, { type: 'kiosk', kiosk: inside })).not.toContain('network-outside');
  });

  it('lock-unavailable: a kiosk on a web device that cannot lock itself', async () => {
    const id = await deviceAs('scanner', 'w-lock');
    await caps(id, WEB);
    expect(await dry(id, { type: 'kiosk', kiosk: kioskBody })).toContain('lock-unavailable');
    expect(await dry(id, { type: 'operator' })).not.toContain('lock-unavailable');
  });

  it.each([
    ['kiosk-settings-required', 'scanner', { type: 'kiosk' }, WEB],
    [
      'no-camera',
      'scanner',
      { type: 'scanner' },
      { ...WEB, camera: 'unavailable', nativeBarcode: true },
    ],
    ['operator-too-small', 'scanner', { type: 'operator' }, { ...WEB, width: 600, height: 400 }],
    ['capability-unknown', 'scanner', { type: 'operator' }, null],
    ['anyone-can-scan', 'kiosk', { type: 'scanner' }, WEB],
  ] as const)('%s', async (code, from, body, c) => {
    const id = await deviceAs(from, `w-${code}`);
    if (c) await caps(id, c);
    else
      await run(db(), "UPDATE scanning_devices SET capabilities = '{}' WHERE scanner_id = ?", [id]);
    expect(await dry(id, body)).toContain(code);
  });
});

// A walk-in template missing from the org is refused after the scope check, which already rejects an
// unknown id, so only the rule itself is reachable here.
it('kiosk-reference-missing: the rule follows the prepared flag', () => {
  const p = {
    to: 'kiosk',
    from: 'scanner',
    storedSettings: {},
    referenceMissing: true,
  } as Prepared;
  expect(switchWarnings(p, null).map((w) => w.code)).toEqual(['kiosk-reference-missing']);
});
