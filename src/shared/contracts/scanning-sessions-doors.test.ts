import { describe, expect, it } from 'vitest';
import { ScannerSettingsWriteSchema } from './scan.ts';
import { ScanPairJoinRequestSchema } from './scan-device.ts';
import { ScanDeviceOverridesWriteSchema } from './scanning-device-overrides-write.ts';
import {
  ScanningSessionSettingsReadSchema,
  ScanningSessionSettingsWriteSchema,
} from './scanning-sessions.ts';
import {
  ScanDeviceOverridesAutoWriteSchema,
  ScanEventDoorsSchema,
  ScanJoinCodeCreateSchema,
  ScanJoinCodeSchema,
  ScannerMoveSchema,
  ScanningSessionSettingsAutoWriteSchema,
} from './scanning-sessions-doors.ts';

const ok = (schema: { safeParse: (v: unknown) => { success: boolean } }, v: unknown) =>
  schema.safeParse(v).success;
const id = '0190a000-0000-7000-8000-000000000001';

const doorAuto = {
  camera: 'auto',
  reader: 'auto',
  nfc: 'auto',
  typed: 'auto',
  lookup: 'auto',
  showPhoto: 'auto',
  staffSignIn: 'auto',
  greenlight: 'auto',
  help: 'auto',
};

describe('auto on writes', () => {
  it('takes auto for every derived door field', () => {
    expect(ScanningSessionSettingsAutoWriteSchema.parse(doorAuto)).toEqual(doorAuto);
  });

  it('keeps every field optional and old values valid', () => {
    expect(ok(ScanningSessionSettingsAutoWriteSchema, {})).toBe(true);
    const old = {
      camera: 'off',
      reader: 'barcode',
      lookup: false,
      staffSignIn: true,
      flow: 'auto',
    };
    expect(ScanningSessionSettingsAutoWriteSchema.parse(old)).toEqual(old);
  });

  it('turns capability inputs off only', () => {
    expect(ok(ScanningSessionSettingsAutoWriteSchema, { nfc: 'off', typed: 'off' })).toBe(true);
    expect(ok(ScanningSessionSettingsAutoWriteSchema, { nfc: 'on' })).toBe(false);
    expect(ok(ScanningSessionSettingsAutoWriteSchema, { typed: true })).toBe(false);
  });

  it('takes auto on a device, but not the door-only fields', () => {
    const device = { camera: 'auto', reader: 'auto', nfc: 'off', typed: 'auto', lookup: 'auto' };
    expect(ScanDeviceOverridesAutoWriteSchema.parse({ ...device, showPhoto: 'auto' })).toEqual({
      ...device,
      showPhoto: 'auto',
    });
    expect(ok(ScanDeviceOverridesAutoWriteSchema, { staffSignIn: 'auto' })).toBe(false);
    expect(ok(ScanDeviceOverridesAutoWriteSchema, { direction: 'in', lookup: true })).toBe(true);
  });

  it('refuses auto where a field has no derive row, and unknown keys', () => {
    expect(ok(ScanningSessionSettingsAutoWriteSchema, { letInAgain: 'auto' })).toBe(false);
    expect(ok(ScanningSessionSettingsAutoWriteSchema, { offline: 'auto' })).toBe(false);
    expect(ok(ScanningSessionSettingsAutoWriteSchema, { hunch: true })).toBe(false);
  });

  it('leaves read and current write shapes without auto', () => {
    expect(ok(ScanningSessionSettingsReadSchema.partial(), { lookup: 'auto' })).toBe(false);
    expect(ok(ScanningSessionSettingsWriteSchema.partial(), { camera: 'auto' })).toBe(false);
    expect(ok(ScanDeviceOverridesWriteSchema, { lookup: 'auto' })).toBe(false);
  });

  it('already takes auto for the arrangement and the Marquee preset', () => {
    expect(ok(ScannerSettingsWriteSchema.shape.display, { arrangement: 'auto' })).toBe(true);
    const display = { arrangement: 'auto', customer: { preset: 'auto' } };
    expect(ok(ScanDeviceOverridesAutoWriteSchema, { display })).toBe(true);
  });
});

describe('join codes', () => {
  it('mints a staff or guest code; only guest takes a type', () => {
    expect(ok(ScanJoinCodeCreateSchema, { family: 'staff' })).toBe(true);
    expect(ok(ScanJoinCodeCreateSchema, { family: 'guest', type: 'kiosk' })).toBe(true);
    expect(ok(ScanJoinCodeCreateSchema, { family: 'guest', type: 'customer' })).toBe(true);
    expect(ok(ScanJoinCodeCreateSchema, { family: 'staff', type: 'kiosk' })).toBe(false);
    expect(ok(ScanJoinCodeCreateSchema, { family: 'guest', type: 'operator' })).toBe(false);
    expect(ok(ScanJoinCodeCreateSchema, { family: 'admin' })).toBe(false);
  });

  it('returns the code, its URL and expiry', () => {
    const code = {
      id: '0190a1b2-c3d4-7e5f-8a9b-0c1d2e3f4a5b',
      code: 'ABCD2345JKMN',
      url: 'https://x.test/scan#join=ABCD2345JKMN',
      expiresAt: 1,
    };
    expect(ScanJoinCodeSchema.parse(code)).toEqual(code);
    expect(ok(ScanJoinCodeSchema, { ...code, url: 'not a url' })).toBe(false);
    expect(ok(ScanJoinCodeSchema, { ...code, code: 'short' })).toBe(false);
  });

  it('pairs with a pairing code or a join code, never both or neither', () => {
    expect(ok(ScanPairJoinRequestSchema, { code: 'ABCDE23456' })).toBe(true);
    expect(ok(ScanPairJoinRequestSchema, { joinCode: 'ABCD2345' })).toBe(true);
    expect(ok(ScanPairJoinRequestSchema, { code: 'ABCDE23456', joinCode: 'ABCD2345' })).toBe(false);
    expect(ok(ScanPairJoinRequestSchema, { joinCode: 'ABCD2345', extra: 1 })).toBe(false);
    expect(ok(ScanPairJoinRequestSchema, {})).toBe(false);
  });
});

describe('moves and event doors', () => {
  it('moves a scanner to a door', () => {
    expect(ok(ScannerMoveSchema, { sessionId: id })).toBe(true);
    expect(ok(ScannerMoveSchema, {})).toBe(false);
    expect(ok(ScannerMoveSchema, { sessionId: id, type: 'operator' })).toBe(false);
  });

  it('lists each door once; empty detaches', () => {
    expect(ok(ScanEventDoorsSchema, { sessionIds: [id] })).toBe(true);
    expect(ok(ScanEventDoorsSchema, { sessionIds: [] })).toBe(true);
    expect(ok(ScanEventDoorsSchema, { sessionIds: [id, id] })).toBe(false);
  });
});
