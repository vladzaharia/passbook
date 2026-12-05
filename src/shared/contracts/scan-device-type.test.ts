import { describe, expect, it } from 'vitest';
import { NativeLockSchema } from './scan-device.ts';
import {
  AppliedTypeSchema,
  DeviceTypeFieldsSchema,
  DeviceTypeUnauthorizedSchema,
  SCAN_TYPE_HEADER,
  ScanDeviceTypeSchema,
  ScanTypeHeadersSchema,
} from './scan-device-type.ts';
import {
  DEVICE_TYPE_BULK_MAX,
  DeviceTypeBulkProblemSchema,
  DeviceTypeBulkSwitchSchema,
  DeviceTypeRefusalSchema,
  DeviceTypeSwitchSchema,
} from './scan-device-type-switch.ts';

const ID = '01936f4a-0000-7000-8000-000000000001';
const ids = (n: number) =>
  Array.from({ length: n }, (_, i) => `01936f4a-0000-7000-8000-${String(i).padStart(12, '0')}`);
const roundTrips = (schema: { parse: (v: unknown) => unknown }, value: unknown) =>
  expect(schema.parse(JSON.parse(JSON.stringify(value)))).toEqual(value);

describe('device type switch contracts', () => {
  it('takes one switch, Kiosk settings only on a Kiosk', () => {
    roundTrips(DeviceTypeSwitchSchema, { type: 'operator', revision: 1, dryRun: true });
    roundTrips(DeviceTypeSwitchSchema, { type: 'monitor', arrangement: 'main', revision: 2 });
    expect(
      DeviceTypeSwitchSchema.safeParse({ type: 'scanner', revision: 1, kiosk: {} }).success,
    ).toBe(false);
    expect(DeviceTypeSwitchSchema.safeParse({ type: 'phone', revision: 1 }).success).toBe(false);
    expect(DeviceTypeSwitchSchema.safeParse({ type: 'scanner' }).success).toBe(false);
    expect(
      DeviceTypeSwitchSchema.safeParse({ type: 'scanner', revision: 1, role: 'scan' }).success,
    ).toBe(false);
  });

  it(`switches 1 to ${DEVICE_TYPE_BULK_MAX} distinct devices at once`, () => {
    roundTrips(DeviceTypeBulkSwitchSchema, {
      deviceIds: ids(DEVICE_TYPE_BULK_MAX),
      type: 'scanner',
    });
    const bad = [[], ids(DEVICE_TYPE_BULK_MAX + 1), [ID, ID]];
    for (const deviceIds of bad)
      expect(DeviceTypeBulkSwitchSchema.safeParse({ deviceIds, type: 'scanner' }).success).toBe(
        false,
      );
  });

  it('reads the stored type for the shell, and the 401 reason that releases its lock', () => {
    const read = { deviceId: 'd1', orgId: 'o1', type: 'kiosk', configEpoch: 3, suspended: true };
    roundTrips(ScanDeviceTypeSchema, read);
    roundTrips(ScanDeviceTypeSchema, { ...read, csrfToken: 'csrf-1' });
    roundTrips(ScanDeviceTypeSchema, { ...read, csrfToken: null });
    expect(ScanDeviceTypeSchema.safeParse({ ...read, suspended: undefined }).success).toBe(false);
    for (const k of ['deviceId', 'orgId'])
      expect(ScanDeviceTypeSchema.safeParse({ ...read, [k]: undefined }).success).toBe(false);
    roundTrips(DeviceTypeUnauthorizedSchema, {
      type: 'about:blank',
      title: 'Unauthorized',
      status: 401,
      code: 'SCANNER_REVOKED',
      detail: 'Pair this device again.',
      reason: 'removed',
      deviceId: 'd1',
    });
    expect(DeviceTypeUnauthorizedSchema.shape.reason.options).toEqual(['unpaired', 'removed']);
  });

  it('names the fence header and the lock states', () => {
    expect(SCAN_TYPE_HEADER).toBe('x-scan-type');
    expect(ScanTypeHeadersSchema.parse({ 'x-scan-type': 'operator' })).toEqual({
      'x-scan-type': 'operator',
    });
    expect(NativeLockSchema.options).toEqual(['none', 'manual', 'pinned', 'managed']);
  });

  it('applies: only a narrow Operator falls back, and a failure is not ok', () => {
    roundTrips(AppliedTypeSchema, { type: 'kiosk', configEpoch: 4, ok: true });
    roundTrips(AppliedTypeSchema, {
      type: 'kiosk',
      configEpoch: 4,
      ok: false,
      reason: 'unsupported',
    });
    roundTrips(AppliedTypeSchema, {
      type: 'operator',
      configEpoch: 4,
      ok: true,
      fallback: 'scanner',
      reason: 'operator-too-small',
    });
    const bad = [
      { ok: true, reason: 'error' },
      { ok: false, fallback: 'scanner', reason: 'operator-too-small' },
      { ok: true, fallback: 'scanner' },
      { ok: true, reason: 'operator-too-small' },
    ];
    expect(
      AppliedTypeSchema.safeParse({
        type: 'kiosk',
        configEpoch: 1,
        ok: true,
        fallback: 'monitor',
        reason: 'operator-too-small',
      }).success,
    ).toBe(false);
    for (const b of bad)
      expect(AppliedTypeSchema.safeParse({ type: 'operator', configEpoch: 1, ...b }).success).toBe(
        false,
      );
  });

  it('carries the type, view, options and status on the device DTO', () => {
    roundTrips(DeviceTypeFieldsSchema, {
      type: 'kiosk',
      view: { type: 'kiosk', suspended: { key: 'scanning.selfCheckIn', includedFrom: 'standard' } },
      allowedTypes: [
        { type: 'scanner', allowed: true },
        {
          type: 'kiosk',
          allowed: false,
          reason: 'plan',
          key: 'scanning.selfCheckIn',
          includedFrom: 'standard',
        },
      ],
      typeStatus: { state: 'pending', requestedAt: 5, appliedAt: null, reason: null },
    });
    expect(DeviceTypeFieldsSchema.parse({})).toEqual({});
  });
});

describe('device type refusals', () => {
  it('names a refused device with its code and the missing plan key', () => {
    roundTrips(DeviceTypeRefusalSchema, {
      code: 'DEVICE_TYPE_UNSUPPORTED',
      plan: 'scanning.display',
    });
    roundTrips(DeviceTypeRefusalSchema, { code: 'DEVICE_TYPE_UNSUPPORTED', reason: 'no-input' });
    expect(DeviceTypeRefusalSchema.safeParse({ code: 'NOPE' }).success).toBe(false);
    roundTrips(DeviceTypeBulkProblemSchema, {
      type: 'about:blank',
      title: 'Unsupported',
      status: 422,
      code: 'DEVICE_TYPE_UNSUPPORTED',
      detail: 'Two devices cannot take Kiosk.',
      feature: 'scanning.selfCheckIn',
      devices: [{ id: ID, code: 'DEVICE_TYPE_UNSUPPORTED' }],
    });
  });
});
