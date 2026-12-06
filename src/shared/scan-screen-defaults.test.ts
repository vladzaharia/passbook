import { describe, expect, it } from 'vitest';
import {
  CustomerDisplaySettingsSchema,
  MARQUEE_PRESETS,
} from './contracts/scan-customer-display.ts';
import { SCREEN_WAYS } from './contracts/scan-screen.ts';
import {
  customerDisplayDefaults,
  HARDWARE_WAY,
  kioskWaysOf,
  waysOf,
} from './scan-screen-defaults.ts';

const NONE = { camera: false, nfc: false, reader: false, typed: false };

describe('waysOf', () => {
  it('returns ways in the staff guide order, each once', () => {
    expect(waysOf({ camera: true, nfc: true, reader: true, typed: true })).toEqual([
      'reader',
      'nfc',
      'camera',
      'typed',
    ]);
    expect(waysOf({ ...NONE, typed: true, camera: true })).toEqual(['camera', 'typed']);
    expect(waysOf(NONE)).toEqual([]);
  });
  it('ignores a linked scanner: its ways come from its own report', () => {
    expect(waysOf({ ...NONE, linked: true } as never)).toEqual([]);
  });
  it('keeps SCREEN_WAYS in the guide order', () => {
    expect(SCREEN_WAYS).toEqual(['reader', 'nfc', 'camera', 'typed']);
  });
});

describe('kioskWaysOf', () => {
  it('reads the camera and a connected NFC reader', () => {
    expect(kioskWaysOf({ camera: 'available', nfcReader: { state: 'ready' } })).toEqual([
      'nfc',
      'camera',
    ]);
  });
  it.each([
    [{ camera: 'unknown' }],
    [{ camera: 'unavailable' }],
    [{ nfcReader: { state: 'disconnected' } }],
    [{ nfcReader: { state: 'error' } }],
    [{}],
  ] as const)('shows no way for %j', (facts) => {
    expect(kioskWaysOf(facts)).toEqual([]);
  });
  it('never offers typing', () => {
    expect(kioskWaysOf({ hardware: [{ kind: 'keyboard' }] })).toEqual([]);
  });

  // The two functions share one kind map: a kind gives the same way on a staff device and a kiosk.
  it.each(Object.entries(HARDWARE_WAY))('parity: hardware kind %s', (kind, way) => {
    const staff = waysOf({ ...NONE, ...(way ? { [way]: true } : {}) });
    expect(kioskWaysOf({ hardware: [{ kind }] })).toEqual(staff);
  });
  it('knows every way a hardware kind can give', () => {
    const given = new Set(Object.values(HARDWARE_WAY).filter(Boolean));
    expect([...given].sort()).toEqual(['camera', 'nfc', 'reader']);
  });
});

describe('customerDisplayDefaults', () => {
  it.each(MARQUEE_PRESETS)('is a valid write for the %s preset', (preset) => {
    const defaults = customerDisplayDefaults(preset);
    expect(defaults.preset).toBe(preset);
    expect(CustomerDisplaySettingsSchema.safeParse(defaults).success).toBe(true);
  });
  it('defaults to auto and keeps every dwell inside the contract bounds', () => {
    const { dwell, preset } = customerDisplayDefaults();
    expect(preset).toBe('auto');
    expect(dwell.okMs).toBeGreaterThanOrEqual(1000);
    expect(dwell.okMs).toBeLessThanOrEqual(15000);
    expect(dwell.seeDeskMs).toBeGreaterThanOrEqual(2000);
    expect(dwell.seeDeskMs).toBeLessThanOrEqual(20000);
  });
  it('hands out a fresh object each call', () => {
    const a = customerDisplayDefaults();
    a.modules.pop();
    expect(customerDisplayDefaults().modules).toHaveLength(2);
  });
});
