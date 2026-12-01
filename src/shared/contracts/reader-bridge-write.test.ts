import { describe, expect, it } from 'vitest';
import {
  isApduAllowed,
  isType2FrameAllowed,
  PROGRAM_TRANSPORTS,
  ReaderOpSchema,
  transportAllows,
  WRITE_TRANSPORTS,
} from './reader-bridge.ts';

/** Shared vectors: Swift and Java allow-lists must give the same answers. */
const write = (apdu: string, passThrough = true) => isApduAllowed(apdu, 'write', { passThrough });
const read = (apdu: string) => isApduAllowed(apdu, 'read', { passThrough: true });
const program = (apdu: string) => isApduAllowed(apdu, 'program', { passThrough: true });

const ALLOWED = [
  // read list is kept
  'FFCA000000',
  'FFB0000410',
  'FF000000023004',
  '00A4000C02E104',
  '00B000000F',
  // Type 2 WRITE through pass-through, first user page, last config page
  'FF00000006A204AABBCCDD',
  'FF00000006A2E6AABBCCDD',
  'FF00000006A229000000FF',
  // PWD_AUTH
  'FF000000051B11223344',
  // PC/SC update binary of one page
  'FFD600040401020304',
  'FFD600E60401020304',
  // ISO update binary on the selected file
  '00D600000402030405',
  '00D6000F03010203',
];
const REFUSED = [
  // pages outside 4..E6: CC, lock bytes, UID, past the config
  'FF00000006A203AABBCCDD',
  'FF00000006A202AABBCCDD',
  'FF00000006A200AABBCCDD',
  'FF00000006A2E7AABBCCDD',
  'FF00000006A2FFAABBCCDD',
  'FFD600030401020304',
  'FFD600E70401020304',
  // wrong lengths and trailing bytes
  'FF00000005A204AABBCC',
  'FF00000007A204AABBCCDD00',
  'FF00000006A204AABBCCDD00',
  'FF000000041B112233',
  'FF000000061B1122334455',
  'FFD60004030102 03'.replace(' ', ''),
  'FFD60004050102030405',
  'FFD600040401020304 00'.replace(' ', ''),
  'FFD601040401020304',
  '00D60000',
  '00D600000402',
  '00D60000040203040500',
  // short file ID form of update binary
  '00D680000402030405',
  // no data
  '00D6000000',
  // other writes and key material
  'FF00000006A304AABBCCDD',
  'FF00000006A004AABBCCDD',
  'FF00000002A004',
  'FF82000006FFFFFFFFFFFF',
  'FF860000050001006000',
  'FFCA020000',
  'E000007700',
  '9071000000',
  '90AD000000',
  '6B',
  '',
];

describe('APDU allow-list: write', () => {
  it.each(ALLOWED)('allows %s', (apdu) => expect(write(apdu)).toBe(true));
  it.each(REFUSED)('refuses %s', (apdu) => expect(write(apdu)).toBe(false));

  it('needs firmware pass-through for the wrapped commands, not for update binary', () => {
    expect(write('FF00000006A204AABBCCDD', false)).toBe(false);
    expect(write('FF000000051B11223344', false)).toBe(false);
    expect(write('FFD600040401020304', false)).toBe(true);
    expect(write('00D600000402030405', false)).toBe(true);
  });

  it('is not allowed on the read intent, and never adds the program wraps', () => {
    for (const apdu of ALLOWED.slice(5)) expect(read(apdu)).toBe(false);
    expect(write('9071000000')).toBe(false);
    expect(program('FF00000006A204AABBCCDD')).toBe(false);
    expect(program('00D600000402030405')).toBe(false);
  });
});

describe('raw Type 2 frames for tagCommand', () => {
  it('allows reads, A2 in pages 4..E6 and PWD_AUTH only', () => {
    for (const f of ['3004', '3A0408', '60', '3C00', 'A204AABBCCDD', 'a2e6aabbccdd', '1B11223344'])
      expect(isType2FrameAllowed(f)).toBe(true);
    for (const f of [
      'A203AABBCCDD',
      'A2E7AABBCCDD',
      'A204AABBCC',
      'A204AABBCCDD00',
      '1B112233',
      '3004 00'.replace(' ', ''),
      '6004',
      'A304AABBCCDD',
      '90',
      '',
      'zz',
    ])
      expect(isType2FrameAllowed(f)).toBe(false);
  });
});

describe('arming and transports', () => {
  const ok = (op: unknown) => ReaderOpSchema.safeParse(op).success;
  it('arms write only with a hold and an expiry', () => {
    expect(ok({ op: 'readerArm', reader: 'r', intent: 'write' })).toBe(false);
    expect(ok({ op: 'readerArm', reader: 'r', intent: 'write', hold: 'h' })).toBe(false);
    expect(ok({ op: 'readerArm', reader: 'r', intent: 'write', hold: 'h', expiresAt: 5 })).toBe(
      true,
    );
  });

  it('keeps program to built-in NFC and USB until BLE passes its gate, never Web Bluetooth', () => {
    expect([...PROGRAM_TRANSPORTS]).toEqual(['builtin', 'usb']);
    expect(transportAllows('program', 'usb')).toBe(true);
    expect(transportAllows('program', 'bluetooth')).toBe(false);
    expect(transportAllows('program', 'web-bluetooth')).toBe(false);
    expect([...WRITE_TRANSPORTS]).toEqual(['builtin', 'usb', 'bluetooth']);
    expect(transportAllows('write', 'bluetooth')).toBe(true);
    expect(transportAllows('write', 'web-bluetooth')).toBe(false);
    expect(transportAllows('write', 'keyboard')).toBe(false);
    expect(transportAllows('read', 'web-bluetooth')).toBe(true);
  });
});
