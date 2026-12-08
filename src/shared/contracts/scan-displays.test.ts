import { describe, expect, it } from 'vitest';
import { ScannerSettingsSchema, ScannerSettingsWriteSchema } from './scan.ts';
import { ScanDeviceCapabilitiesSchema } from './scan-device.ts';
import {
  ArrangementKeySchema,
  AssignDisplaysOpSchema,
  DisplayEventSchema,
  DisplayPostOpSchema,
} from './scan-displays.ts';
import {
  CreateScanningDeviceSchema,
  ScanningDeviceSchema,
  ScanningSessionSettingsSchema,
  UpdateScanningDeviceSchema,
} from './scanning-sessions.ts';

const caps = {
  width: 800,
  height: 600,
  touch: true,
  camera: 'available',
  keyboard: false,
  nativeBarcode: false,
  surfaces: ['phone'],
  preferred: 'phone',
};

describe('display arrangement contract', () => {
  it('keeps old payloads valid', () => {
    expect(ScanDeviceCapabilitiesSchema.safeParse(caps).success).toBe(true);
    expect(CreateScanningDeviceSchema.safeParse({ name: 'Door' }).success).toBe(true);
    expect(UpdateScanningDeviceSchema.safeParse({ name: 'Door' }).success).toBe(true);
  });

  it('reports displays and the arrangement in force', () => {
    const report = {
      ...caps,
      displays: [{ id: 'main', kind: 'inner', width: 669, height: 951 }],
      arrangement: { key: 'auto', source: 'setup' },
    };
    expect(ScanDeviceCapabilitiesSchema.parse(report).arrangement?.source).toBe('setup');
    expect(
      ScanDeviceCapabilitiesSchema.safeParse({
        ...report,
        arrangement: { key: 'auto', source: 'x' },
      }).success,
    ).toBe(false);
  });

  it('takes an optional resolved Marquee preset and only a known one', () => {
    const parse = (marqueePreset: unknown) =>
      ScanDeviceCapabilitiesSchema.safeParse({ ...caps, marqueePreset }).success;
    expect(parse('validator')).toBe(true);
    expect(parse('desk')).toBe(true);
    expect(parse('auto')).toBe(false);
    expect(parse('hologram')).toBe(false);
  });

  it('validates settings writes against the registry and accepts a newer key on reads', () => {
    const write = (arrangement: string) =>
      ScannerSettingsWriteSchema.partial().safeParse({ display: { arrangement } }).success;
    expect(write('inside')).toBe(true);
    expect(write('triple-fold')).toBe(false);
    expect(ArrangementKeySchema.safeParse('main-external').success).toBe(true);
    expect(ScannerSettingsSchema.shape.display.parse({ arrangement: 'triple-fold' })).toEqual({
      arrangement: 'triple-fold',
    });
  });

  it('takes only the Screen group in session display and no device arrangement write', () => {
    const session = ScanningSessionSettingsSchema.partial();
    expect(session.safeParse({ display: { arrangement: 'x' } }).success).toBe(false);
    expect(session.safeParse({ display: { customer: {} } }).success).toBe(true);
    expect('display' in ScanningDeviceSchema.shape.settings.shape).toBe(false);
    expect(UpdateScanningDeviceSchema.safeParse({ arrangement: 'inside' }).success).toBe(false);
    expect(CreateScanningDeviceSchema.safeParse({ arrangement: 'inside' }).success).toBe(false);
  });

  it('has no input-bearing role on a secondary display', () => {
    const ok = { op: 'assignDisplays', id: 'a', assign: { outer: 'customer', external: 'off' } };
    expect(AssignDisplaysOpSchema.safeParse(ok).success).toBe(true);
    for (const role of ['scanner', 'operator', 'auto']) {
      expect(AssignDisplaysOpSchema.safeParse({ ...ok, assign: { outer: role } }).success).toBe(
        false,
      );
    }
    expect(AssignDisplaysOpSchema.safeParse({ ...ok, assign: { main: 'customer' } }).success).toBe(
      false,
    );
  });

  it('parses the displays event, its result and displayPost', () => {
    const regions = [
      { id: 'main', kind: 'inner', width: 669, height: 951, available: true },
      {
        id: 'outer',
        kind: 'cover',
        width: 466,
        height: 678,
        available: false,
        reason: 'needsCamera',
      },
    ];
    const shown = (deviceKind: string | undefined, list: unknown[]) =>
      DisplayEventSchema.safeParse({ event: 'displays', deviceKind, regions: list }).success;
    expect(shown('foldable', regions)).toBe(true);
    expect(shown(undefined, regions)).toBe(false);
    expect(shown('phone', [{ ...regions[0], width: 411.43 }])).toBe(true);
    expect(
      DisplayEventSchema.safeParse({
        event: 'displaysResult',
        id: 'a',
        ok: false,
        code: 'UNSUPPORTED',
      }).success,
    ).toBe(true);
    expect(
      DisplayPostOpSchema.safeParse({ op: 'displayPost', region: 'outer', message: { a: 1 } })
        .success,
    ).toBe(true);
    expect(
      DisplayPostOpSchema.safeParse({ op: 'displayPost', region: 'main', message: {} }).success,
    ).toBe(false);
    const post = (message?: unknown) =>
      DisplayPostOpSchema.safeParse({ op: 'displayPost', region: 'external', message }).success;
    expect(post({ s: 'x'.repeat(9000) })).toBe(false);
    expect(post({ s: 'é'.repeat(5000) })).toBe(false);
    expect(post()).toBe(false);
  });
});
