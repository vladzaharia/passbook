import { describe, expect, it } from 'vitest';
import { nullLogger } from '../../platform/log.ts';
import { ownDeviceKeys } from './own-device-keys.ts';

describe('ownDeviceKeys', () => {
  it('keeps the device’s own keys, including the network lock', () => {
    const raw = JSON.stringify({ network: { cidrs: ['203.0.113.0/24'] }, kiosk: {}, other: 1 });
    expect(ownDeviceKeys(raw, nullLogger)).toEqual({
      network: { cidrs: ['203.0.113.0/24'] },
      kiosk: {},
    });
  });

  it('answers null for settings that are not JSON, so no caller drops a lock', () => {
    expect(ownDeviceKeys('{not json', nullLogger)).toBeNull();
  });
});
