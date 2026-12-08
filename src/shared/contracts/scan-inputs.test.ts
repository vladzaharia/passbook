import { describe, expect, it } from 'vitest';
import { SCAN_INPUTS_COPY } from '../copy/scan-inputs.ts';
import { defaultNfcReaderSettings, nfcExternalOf, readerMayRead } from './nfc-reader.ts';
import { ScannerSettingsSchema, ScannerSettingsWriteSchema } from './scan.ts';
import { NativeScannerCapabilitiesSchema } from './scan-device.ts';
import { inputSwitchOf, SCAN_INPUT_KEYS, ScanInputsSettingsSchema } from './scan-inputs.ts';
import { ScanInputFactsSchema } from './scan-session.ts';
import { ScanDeviceOverridesWriteSchema } from './scanning-device-overrides-write.ts';
import {
  ScanDeviceOverridesSchema,
  ScanningSessionSettingsSchema,
  ScanningSessionSettingsWriteSchema,
} from './scanning-sessions.ts';

const stored = {
  flow: 'auto',
  defaultActionId: null,
  roleWithoutSignIn: 'door',
  staffSignIn: false,
  letInAgain: 'manager',
  lookup: true,
  offline: false,
  dailyAmount: null,
  reader: 'none',
} as const;
const inputs = { camera: 'auto', barcode: 'off', nfc: 'auto', nfcExternal: 'off', typed: 'auto' };

describe('scan inputs settings', () => {
  it.each(['none', 'barcode', 'nfc'])('reads a stored reader %s', (reader) => {
    for (const schema of [ScannerSettingsSchema, ScanningSessionSettingsSchema])
      expect(schema.safeParse({ ...stored, reader }).success).toBe(true);
    expect(ScanDeviceOverridesSchema.safeParse({ reader }).success).toBe(true);
  });

  it('still takes the deprecated reader on every write until I5', () => {
    for (const schema of [ScannerSettingsWriteSchema, ScanningSessionSettingsWriteSchema]) {
      expect(schema.safeParse({ ...stored, reader: 'none' }).success).toBe(true);
      expect(schema.safeParse({ ...stored, reader: 'nfc', inputs }).success).toBe(true);
    }
    expect(ScanDeviceOverridesWriteSchema.safeParse({ reader: 'nfc' }).success).toBe(true);
  });

  it('round-trips inputs on read and write', () => {
    for (const schema of [
      ScannerSettingsSchema,
      ScannerSettingsWriteSchema,
      ScanningSessionSettingsSchema,
      ScanningSessionSettingsWriteSchema,
    ])
      expect(schema.parse({ ...stored, inputs }).inputs).toEqual(inputs);
    expect(ScanDeviceOverridesWriteSchema.parse({ inputs }).inputs).toEqual(inputs);
    expect(ScanDeviceOverridesSchema.parse({ inputs }).inputs).toEqual(inputs);
  });

  it('refuses an unknown switch value or key on write and reads absent as auto', () => {
    expect(ScanInputsSettingsSchema.safeParse({ nfc: 'on' }).success).toBe(false);
    expect(ScanInputsSettingsSchema.safeParse({ wifi: 'off' }).success).toBe(false);
    for (const key of SCAN_INPUT_KEYS) expect(inputSwitchOf(undefined, key)).toBe('auto');
    expect(inputSwitchOf({ barcode: 'off' }, 'barcode')).toBe('off');
  });

  it('labels every input', () => {
    expect(Object.keys(SCAN_INPUTS_COPY.label)).toEqual([...SCAN_INPUT_KEYS]);
    expect(SCAN_INPUTS_COPY.startWithCamera).toBe('Start with camera');
  });
});

describe('external NFC reader switch', () => {
  const reader = { pinned: true, pinnedBy: 'staffMenu' } as const;

  it('reads use: false as nfcExternal off for one deploy', () => {
    expect(nfcExternalOf(undefined, { use: false })).toBe('off');
    expect(nfcExternalOf(undefined, { use: true })).toBe('auto');
    expect(nfcExternalOf({ nfcExternal: 'off' }, { use: true })).toBe('off');
    expect(readerMayRead({ role: 'scan', settings: { use: true }, reader })).toBe(true);
    expect(
      readerMayRead({
        role: 'scan',
        settings: { use: true },
        inputs: { nfcExternal: 'off' },
        reader,
      }),
    ).toBe(false);
  });

  it('keeps the kiosk default off', () => {
    expect(defaultNfcReaderSettings('kiosk').use).toBe(false);
  });
});

describe('input facts and native presence', () => {
  it('extends the facts additively', () => {
    const old = { nfc: true };
    expect(ScanInputFactsSchema.safeParse(old).success).toBe(true);
    expect(
      ScanInputFactsSchema.safeParse({ ...old, camera: true, barcode: false, typed: true }).success,
    ).toBe(true);
  });

  const caps = {
    platform: 'android',
    appVersion: '2.1',
    camera: { available: true, permission: 'granted' },
    keyboard: { supported: true, connected: false, connectionObservable: true },
    nfc: { available: true, reading: true, formats: ['ndef'] },
    vas: { deviceSupported: false, available: false, reader: 'none', reason: '' },
    customerDisplay: { supported: false, available: false, active: false },
  };

  it('parses the old shape with externalReader and the new one with inputs alone', () => {
    const old = { ...caps, externalReader: { mode: 'keyboard', connected: false } };
    expect(NativeScannerCapabilitiesSchema.safeParse(old).success).toBe(true);
    const next = {
      ...caps,
      inputs: {
        camera: true,
        barcode: true,
        nfc: true,
        externalNfc: [{ transport: 'usb', connected: true }],
      },
    };
    expect(NativeScannerCapabilitiesSchema.safeParse(next).success).toBe(true);
    const tooMany = Array(5).fill({ transport: 'bluetooth', connected: false });
    expect(
      NativeScannerCapabilitiesSchema.safeParse({
        ...next,
        inputs: { ...next.inputs, externalNfc: tooMany },
      }).success,
    ).toBe(false);
  });
});
