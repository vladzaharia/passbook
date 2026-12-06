import { describe, expect, it } from 'vitest';
import { type BarFacts, waysOf as barWaysOf } from '../web/scan/ui/input-controls.ts';
import {
  CustomerDisplaySettingsSchema,
  MARQUEE_PRESETS,
} from './contracts/scan-customer-display.ts';
import type { ReportedHardware } from './contracts/scan-hardware.ts';
import { SCREEN_WAYS } from './contracts/scan-screen.ts';
import {
  customerDisplayDefaults,
  HARDWARE_WAY,
  type KioskWayFacts,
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
  it('keeps SCREEN_WAYS in the guide order', () => {
    expect(SCREEN_WAYS).toEqual(['reader', 'nfc', 'camera', 'typed']);
  });
});

describe('kioskWaysOf', () => {
  it('reads the camera and a connected NFC reader in use', () => {
    expect(kioskWaysOf({ camera: 'available', nfcReader: { state: 'ready' } }, true)).toEqual([
      'nfc',
      'camera',
    ]);
  });
  it('counts a reader that reads as a keyboard as NFC', () => {
    expect(kioskWaysOf({ nfcReader: { state: 'keyboard' } }, true)).toEqual(['nfc']);
  });
  it('shows no NFC while the reader is ready but not in use', () => {
    expect(kioskWaysOf({ nfcReader: { state: 'ready' } }, false)).toEqual([]);
    expect(kioskWaysOf({ nfcReader: { state: 'keyboard' } }, false)).toEqual([]);
    expect(kioskWaysOf({ hardware: [{ kind: 'nfc-reader' }] }, false)).toEqual([]);
  });
  it.each([
    [{ camera: 'unknown' }],
    [{ camera: 'unavailable' }],
    [{ nfcReader: { state: 'disconnected' } }],
    [{ nfcReader: { state: 'connecting' } }],
    [{ nfcReader: { state: 'standby' } }],
    [{ nfcReader: { state: 'error' } }],
    [{ nfcReader: { state: 'none' } }],
    [{}],
  ] as const)('shows no way for %j', (facts) => {
    expect(kioskWaysOf(facts, true)).toEqual([]);
  });
  it('never offers typing', () => {
    expect(kioskWaysOf({ hardware: [{ kind: 'keyboard' }] }, true)).toEqual([]);
  });
  it('keeps a paired external NFC reader as nfc, never reader', () => {
    expect(kioskWaysOf({ hardware: [{ kind: 'nfc-reader' }] }, true)).toEqual(['nfc']);
    expect(kioskWaysOf({ hardware: [{ kind: 'usb' }, { kind: 'bluetooth' }] }, true)).toEqual([]);
  });
  it('reads a barcode reader as reader', () => {
    expect(kioskWaysOf({ hardware: [{ kind: 'barcode' }] }, false)).toEqual(['reader']);
  });

  // The two functions share one kind map: a kind gives the same way on a staff device and a kiosk.
  it.each(Object.entries(HARDWARE_WAY))('parity: hardware kind %s', (kind, way) => {
    const staff = waysOf({ ...NONE, ...(way ? { [way]: true } : {}) });
    // A camera comes from its status on a kiosk, not from the hardware list.
    const facts: KioskWayFacts =
      kind === 'camera'
        ? { camera: 'available' }
        : { hardware: [{ kind: kind as ReportedHardware['kind'] }] };
    expect(kioskWaysOf(facts, true)).toEqual(staff);
  });
  // The input bar's own mapping (`input-controls.ts`): the bar has no barcode control, so a barcode
  // reader gives no way there and `reader` on a kiosk only.
  it.each(Object.keys(HARDWARE_WAY))('parity with the input bar: hardware kind %s', (kind) => {
    const bar: BarFacts = {
      hasCamera: kind === 'camera',
      camera: 'live',
      nfc: { enabled: kind === 'nfc', device: kind === 'nfc' ? 'continuous' : null },
      reader: { paired: kind === 'nfc-reader' },
      type: false,
    };
    const facts: KioskWayFacts =
      kind === 'camera'
        ? { camera: 'available' }
        : { hardware: [{ kind: kind as ReportedHardware['kind'] }] };
    const expected = kind === 'barcode' ? [] : barWaysOf(bar).ways;
    const kiosk = kioskWaysOf(facts, true);
    expect(kind === 'barcode' ? kiosk.filter((way) => way !== 'reader') : kiosk).toEqual(expected);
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
