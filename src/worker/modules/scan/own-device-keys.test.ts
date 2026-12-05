import { describe, expect, it } from 'vitest';
import type { Logger } from '../../platform/log.ts';
import { ownDeviceKeys } from './own-device-keys.ts';

const ref = { orgId: 'o1', scannerId: 's1' };
const row = (settings: string) => ({ settings, org_id: 'o1', scanner_id: 's1' });
const logger = () => {
  const errors: { event: string; fields: unknown }[] = [];
  const log = { error: (event: string, fields: unknown) => void errors.push({ event, fields }) };
  return { log: log as unknown as Logger, errors };
};

describe('ownDeviceKeys', () => {
  it('keeps only the device own keys', () => {
    const { log, errors } = logger();
    const kept = ownDeviceKeys(row('{"kiosk":{"a":1},"reloadedAt":5,"other":true}'), log);
    expect(kept).toEqual({ kiosk: { a: 1 }, reloadedAt: 5 });
    expect(errors).toEqual([]);
  });

  const logged = [
    {
      event: 'scan.device_settings_unreadable',
      fields: { ...ref, code: 'SCAN_DEVICE_SETTINGS_UNREADABLE' },
    },
  ];

  it.each(['null', '"text"', '[1]', '7'])(
    'logs %s as an error with its ids and keeps nothing',
    (raw) => {
      const { log, errors } = logger();
      expect(ownDeviceKeys(row(raw), log)).toEqual({});
      expect(errors).toEqual(logged);
    },
  );

  it('answers null for text that does not parse, and logs it', () => {
    const { log, errors } = logger();
    expect(ownDeviceKeys(row('{bad'), log)).toBeNull();
    expect(errors).toEqual(logged);
  });

  it('keeps the network lock', () => {
    const { log } = logger();
    const raw = JSON.stringify({ network: { cidrs: ['203.0.113.0/24'] }, kiosk: {}, other: 1 });
    expect(ownDeviceKeys(row(raw), log)).toEqual({
      network: { cidrs: ['203.0.113.0/24'] },
      kiosk: {},
    });
  });
});
