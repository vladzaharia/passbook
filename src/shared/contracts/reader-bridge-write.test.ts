import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { canonicalTagUid, TagReadSchema } from './nfc-tag-read.ts';
import {
  BRIDGE_NEVER_LOG,
  PROGRAM_TRANSPORTS,
  ReaderOpSchema,
  transportAllows,
  WRITE_TRANSPORTS,
} from './reader-bridge.ts';
import { type ReaderVectors, readerVectorMismatches } from './reader-vectors.ts';

const vectors = JSON.parse(
  readFileSync('test/vectors/reader-allow-list.json', 'utf8'),
) as ReaderVectors;

describe('shared allow-list vectors', () => {
  it('the TypeScript matcher gives every answer in the file', () => {
    expect(readerVectorMismatches(vectors)).toEqual([]);
  });

  it('covers the refusals the review named', () => {
    const refused = (page: string, data: string, chip: string) =>
      vectors.apdu.some(
        (v) =>
          !v.allowed &&
          v.intent === 'write' &&
          v.chip === chip &&
          (!v.lock || v.lock === 'none') &&
          v.apdu.includes(`A2${page}${data}`),
      );
    expect(refused('E4', '40000000', 'ntag216')).toBe(true); // CFGLCK
    expect(refused('E4', '07000000', 'ntag216')).toBe(true); // AUTHLIM
    expect(refused('2C', 'AABBCCDD', 'mf0ulc')).toBe(true); // Ultralight C key page
    expect(refused('28', 'AABBCCDD', 'ntag213')).toBe(true); // NTAG213 dynamic lock
  });
});

describe('ISO 15693 IDs are MSB-first', () => {
  const base = { tech: 'v', type: 'type5', source: 'native' } as const;
  it('normalises both reader orders to one ID, and refuses the raw LSB-first one', () => {
    expect(canonicalTagUid('D4C3B2A1000104E0', 'v', 'lsb')).toBe('E0040100A1B2C3D4');
    expect(canonicalTagUid('E0040100A1B2C3D4', 'v', 'msb')).toBe('E0040100A1B2C3D4');
    expect(canonicalTagUid('E00102030405E0E0', 'v', 'msb')).toBe('E00102030405E0E0');
    expect(canonicalTagUid('E00102030405E0E0', 'v', 'lsb')).toBe('E0E00504030201E0');
    expect(TagReadSchema.safeParse({ ...base, uid: 'E0040100A1B2C3D4' }).success).toBe(true);
    expect(TagReadSchema.safeParse({ ...base, uid: 'D4C3B2A1000104E0' }).success).toBe(false);
  });
});

describe('arming and transports', () => {
  const ok = (op: unknown) => ReaderOpSchema.safeParse(op).success;
  it('arms write only with a hold and an expiry, and takes a lock flag', () => {
    expect(ok({ op: 'readerArm', reader: 'r', intent: 'write' })).toBe(false);
    expect(
      ok({
        op: 'readerArm',
        reader: 'r',
        intent: 'write',
        hold: '0191a2b3-c4d5-7e6f-8a9b-0c1d2e3f4a5b',
      }),
    ).toBe(false);
    expect(
      ok({
        op: 'readerArm',
        reader: 'r',
        intent: 'write',
        hold: '0191a2b3-c4d5-7e6f-8a9b-0c1d2e3f4a5b',
        expiresAt: 5,
      }),
    ).toBe(true);
    expect(
      ok({
        op: 'readerArm',
        reader: 'r',
        intent: 'write',
        hold: '0191a2b3-c4d5-7e6f-8a9b-0c1d2e3f4a5b',
        expiresAt: 5,
        lock: true,
      }),
    ).toBe(true);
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

  it('names the bridge fields shells never log', () => {
    expect([...BRIDGE_NEVER_LOG]).toEqual(['frames', 'apdus', 'responses']);
  });
});
