import { describe, expect, it } from 'vitest';
import { ScannerSettingsSchema } from './scan.ts';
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

  it('validates writes against the registry and accepts a newer key on reads', () => {
    expect(UpdateScanningDeviceSchema.safeParse({ arrangement: 'inside' }).success).toBe(true);
    expect(UpdateScanningDeviceSchema.safeParse({ arrangement: null }).success).toBe(true);
    expect(UpdateScanningDeviceSchema.safeParse({ arrangement: 'triple-fold' }).success).toBe(
      false,
    );
    expect(
      CreateScanningDeviceSchema.safeParse({ deviceRole: 'customer', arrangement: 'auto' }).success,
    ).toBe(false);
    expect(ArrangementKeySchema.safeParse('main-external').success).toBe(true);
    const settings = ScannerSettingsSchema.shape.display.parse({ arrangement: 'triple-fold' });
    expect(settings?.arrangement).toBe('triple-fold');
    expect(ScanningDeviceSchema.shape.arrangement.parse('triple-fold')).toBe('triple-fold');
    expect(ScanningDeviceSchema.shape.arrangement.parse(undefined)).toBeUndefined();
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
    expect(DisplayEventSchema.safeParse({ event: 'displays', regions }).success).toBe(true);
    expect(
      DisplayEventSchema.safeParse({
        event: 'displaysResult',
        id: 'a',
        ok: false,
        code: 'UNSUPPORTED_ROLE',
      }).success,
    ).toBe(true);
    expect(
      DisplayPostOpSchema.safeParse({ op: 'displayPost', region: 'outer', message: { a: 1 } })
        .success,
    ).toBe(true);
    expect(
      DisplayPostOpSchema.safeParse({ op: 'displayPost', region: 'main', message: {} }).success,
    ).toBe(false);
    expect(
      DisplayPostOpSchema.safeParse({
        op: 'displayPost',
        region: 'external',
        message: { s: 'x'.repeat(9000) },
      }).success,
    ).toBe(false);
  });
});
