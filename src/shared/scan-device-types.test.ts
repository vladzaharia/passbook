import { describe, expect, it } from 'vitest';
import type { ScanDeviceCapabilities } from './contracts/scan-device.ts';
import {
  type DeviceTypeOption,
  DeviceTypeOptionSchema,
  DeviceTypeViewSchema,
} from './contracts/scan-device-type.ts';
import { DEVICE_TYPE_COPY } from './copy/scan-device-types.ts';
import type { EntitlementValues } from './entitlement-impact.ts';
import {
  allowedSurfacesOf,
  DEVICE_TYPE_KEY,
  deviceTypeOptions,
  LAPSED_TYPE,
  typeView,
} from './scan-device-types.ts';
import { DEVICE_TYPES, type DeviceType, typeOf } from './scan-roles.ts';
import { CONSOLE_MIN_WIDTH } from './scan-surfaces.ts';

const ALL: EntitlementValues = {
  'scanning.desk': 1,
  'scanning.display': 1,
  'scanning.selfCheckIn': 1,
};
const NONE: EntitlementValues = {
  'scanning.desk': 0,
  'scanning.display': 0,
  'scanning.selfCheckIn': 0,
};
const caps = (over: Partial<ScanDeviceCapabilities> = {}): ScanDeviceCapabilities => ({
  width: 1280,
  height: 800,
  touch: true,
  camera: 'available',
  keyboard: true,
  nativeBarcode: false,
  surfaces: ['phone', 'operator'],
  preferred: 'operator',
  ...over,
});
const byType = (options: DeviceTypeOption[]) =>
  Object.fromEntries(options.map((o) => [o.type, o])) as Record<DeviceType, DeviceTypeOption>;

describe('deviceTypeOptions', () => {
  it('lists every type once, in order, each a valid option', () => {
    const options = deviceTypeOptions(ALL, 'live', caps());
    expect(options.map((o) => o.type)).toEqual([...DEVICE_TYPES]);
    for (const o of options) expect(DeviceTypeOptionSchema.parse(o)).toEqual(o);
    expect(options.every((o) => o.allowed && o.reason === undefined)).toBe(true);
  });

  it('refuses a gated type the plan lacks, with the key, Season Pass and the add-on', () => {
    const addonFor = (key: string) => (key === 'scanning.display' ? 'customer-screen' : null);
    const o = byType(deviceTypeOptions(NONE, 'live', caps(), addonFor));
    expect(o.operator).toEqual({
      type: 'operator',
      allowed: false,
      reason: 'plan',
      key: 'scanning.desk',
      includedFrom: 'standard',
    });
    expect(o.customer).toMatchObject({
      allowed: false,
      key: 'scanning.display',
      addonId: 'customer-screen',
    });
    expect(o.kiosk).toMatchObject({
      allowed: false,
      key: 'scanning.selfCheckIn',
      includedFrom: 'standard',
    });
    expect(o.scanner.allowed && o.monitor.allowed).toBe(true);
  });

  it('fails closed on a missing key', () => {
    const o = byType(deviceTypeOptions({}, 'live', caps()));
    expect([o.operator.allowed, o.customer.allowed, o.kiosk.allowed]).toEqual([
      false,
      false,
      false,
    ]);
  });

  it('waives in Test only the keys the org holds a row for', () => {
    expect(deviceTypeOptions(NONE, 'test', caps()).every((o) => o.allowed)).toBe(true);
    const o = byType(deviceTypeOptions({ 'scanning.desk': 0 }, 'test', caps()));
    expect(o.operator.allowed).toBe(true);
    expect(o.kiosk).toMatchObject({ allowed: false, reason: 'plan' });
  });

  it('previews the Handheld below the Console floor, and allows it', () => {
    const narrow = byType(deviceTypeOptions(ALL, 'live', caps({ width: CONSOLE_MIN_WIDTH - 1 })));
    expect(narrow.operator).toEqual({
      type: 'operator',
      allowed: true,
      fallback: 'scanner',
      reason: 'operator-too-small',
    });
    const wide = byType(deviceTypeOptions(ALL, 'live', caps({ width: CONSOLE_MIN_WIDTH })));
    expect(wide.operator).toEqual({ type: 'operator', allowed: true });
  });

  it('refuses Scanner and Kiosk with no camera and no reader; the always-set keyboard flag is not a reader', () => {
    const none = byType(
      deviceTypeOptions(ALL, 'live', caps({ camera: 'unavailable', keyboard: true })),
    );
    expect(none.scanner).toEqual({ type: 'scanner', allowed: false, reason: 'no-input' });
    expect(none.kiosk).toEqual({ type: 'kiosk', allowed: false, reason: 'no-input' });
    expect([none.operator.allowed, none.customer.allowed, none.monitor.allowed]).toEqual([
      true,
      true,
      true,
    ]);
    const barcode = { kind: 'barcode', count: 1, builtIn: false, connected: true } as const;
    const withReader = (state: 'ready' | 'error') =>
      byType(
        deviceTypeOptions(
          ALL,
          'live',
          caps({ camera: 'unavailable', hardware: [{ ...barcode, state }] }),
        ),
      ).scanner.allowed;
    expect([withReader('ready'), withReader('error')]).toEqual([true, false]);
  });

  it('allows with capability-unknown when nothing was reported', () => {
    const o = byType(deviceTypeOptions(ALL, 'live', null));
    for (const t of ['scanner', 'operator', 'kiosk'] as const)
      expect(o[t]).toEqual({ type: t, allowed: true, reason: 'capability-unknown' });
    expect(byType(deviceTypeOptions(ALL, 'live', caps({ camera: 'unknown' }))).scanner.reason).toBe(
      'capability-unknown',
    );
  });

  it('derives the old layout list until T2', () => {
    expect(allowedSurfacesOf(deviceTypeOptions(ALL, 'live', caps()))).toEqual([
      'phone',
      'operator',
    ]);
    expect(allowedSurfacesOf(deviceTypeOptions(NONE, 'live', caps()))).toEqual(['phone']);
  });
});

describe('typeView: a lapsed plan never raises trust', () => {
  const suspended = (key: string) => ({ key, includedFrom: 'standard' });

  it('follows the fallback table', () => {
    expect(typeView('kiosk', NONE, 'live')).toEqual({
      type: 'kiosk',
      suspended: suspended('scanning.selfCheckIn'),
    });
    expect(LAPSED_TYPE.kiosk?.screen).toBe('closed');
    expect(typeView('customer', NONE, 'live')).toEqual({
      type: 'customer',
      suspended: suspended('scanning.display'),
    });
    expect(LAPSED_TYPE.customer?.screen).toBe('idle');
    expect(typeView('operator', NONE, 'live')).toEqual({
      type: 'scanner',
      suspended: suspended('scanning.desk'),
    });
  });

  it('never suspends Scanner or Monitor, and shows the type while the plan holds', () => {
    for (const type of DEVICE_TYPES) {
      const view = typeView(type, ALL, 'live');
      expect(view).toEqual({ type });
      expect(DeviceTypeViewSchema.parse(view)).toEqual(view);
    }
    expect(typeView('scanner', {}, 'live')).toEqual({ type: 'scanner' });
    expect(typeView('monitor', {}, 'live')).toEqual({ type: 'monitor' });
  });

  it('keeps the lapse table in step with the gated types', () => {
    for (const type of DEVICE_TYPES)
      expect(LAPSED_TYPE[type] !== undefined, type).toBe(DEVICE_TYPE_KEY[type] !== null);
    expect(typeView('kiosk', NONE, 'test').suspended).toBeUndefined();
  });

  it.each(DEVICE_TYPES.map((type) => [type] as const))(
    '%s: held, lapsed, and Test with and without a plan row',
    (type) => {
      const gated = DEVICE_TYPE_KEY[type] !== null;
      const lapsedTo = LAPSED_TYPE[type]?.view ?? type;
      expect(typeView(type, ALL, 'live').suspended).toBeUndefined();
      expect(typeView(type, ALL, 'test').suspended).toBeUndefined();
      expect(typeView(type, NONE, 'live').suspended !== undefined).toBe(gated);
      expect(typeView(type, NONE, 'live').type).toBe(lapsedTo);
      // Test waives a key the org has a row for; with no row the device stays suspended.
      expect(typeView(type, NONE, 'test').suspended).toBeUndefined();
      expect(typeView(type, {}, 'test').suspended !== undefined).toBe(gated);
      expect(typeView(type, {}, 'test').type).toBe(lapsedTo);
    },
  );

  it('names every type and reason', () => {
    expect(Object.keys(DEVICE_TYPE_COPY.names)).toEqual([...DEVICE_TYPES]);
    expect(DEVICE_TYPE_COPY.names.customer).toBe('Customer screen');
  });
});

describe('a default Staff device', () => {
  it('reads auto as Scanner, never suspended on a plan without scanning.desk', () => {
    const type = typeOf('scan', 'auto');
    expect(type).toBe('scanner');
    expect(typeView(type as DeviceType, NONE, 'live')).toEqual({ type: 'scanner' });
  });
});
