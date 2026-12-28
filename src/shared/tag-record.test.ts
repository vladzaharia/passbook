import { describe, expect, it } from 'vitest';
import vectors from '../../test/vectors/tag-record.json';
import {
  bytesToHex,
  encodeRecordBody,
  encodeTagRecord,
  entryActiveAt,
  hexToBytes,
  issuedFromMs,
  issuedToMs,
  parseTagRecord,
  recordExpiresMs,
  recordFromBase64Url,
  recordToBase64Url,
  TagRecordError,
  type TagRecordHeader,
  tryParseTagRecord,
} from './tag-record.ts';

const one = hexToBytes(vectors.records[0]!.bytes);
const largest = parseTagRecord(hexToBytes(vectors.records[1]!.bytes));
describe('compact v1', () => {
  it.each(vectors.records)('parses and re-encodes $count units', (v) => {
    const r = parseTagRecord(hexToBytes(v.bytes));
    expect(r).toMatchObject({
      version: 1,
      alg: 1,
      kid: 10,
      issued: 0x080520,
      ttlHours: 24,
      handle: '0818283848586878',
    });
    expect(r.entries).toHaveLength(v.count);
    expect(r.entries[0]).toEqual({
      catalog: 1,
      product: 23,
      unit: 9,
      startHours: 0,
      durationHours: 10,
    });
    expect(r.body).toHaveLength(17 + 7 * v.count);
    expect(v.signedInput.endsWith(bytesToHex(r.body))).toBe(true);
    expect(bytesToHex(encodeTagRecord(r, r.sig))).toBe(v.bytes);
  });
  it('round-trips all allowed lengths and respects subarray boundaries', () => {
    for (let n = 1; n <= 8; n++) {
      const raw = encodeTagRecord(
        { ...largest, entries: largest.entries.slice(0, n) },
        largest.sig,
      );
      const view = new Uint8Array(raw.length + 5);
      view.set(raw, 3);
      const parsed = parseTagRecord(view.subarray(3, 3 + raw.length));
      view.fill(0);
      expect(raw).toHaveLength(81 + n * 7);
      expect(encodeTagRecord(parsed, parsed.sig)).toEqual(raw);
      expect(recordFromBase64Url(recordToBase64Url(raw))).toEqual(raw);
    }
    for (const text of ['AA==', 'a', 'AB', 'A'.repeat(184)])
      expect(() => recordFromBase64Url(text)).toThrow(TagRecordError);
  });
  it('counts minutes from the epoch and hours from issue, with exclusive upper bounds', () => {
    expect(issuedFromMs(issuedToMs(0xffffff))).toBe(0xffffff);
    expect(() => issuedFromMs(issuedToMs(0x1000000))).toThrow();
    expect(() => issuedFromMs(vectors.epochMs - 1)).toThrow();
    const entry = { ...largest.entries[0]!, startHours: 1, durationHours: 2 };
    expect(entryActiveAt(0, entry, vectors.epochMs + 3599999)).toBe(false);
    expect(entryActiveAt(0, entry, vectors.epochMs + 3600000)).toBe(true);
    expect(entryActiveAt(0, entry, vectors.epochMs + 10800000)).toBe(false);
    expect(recordExpiresMs({ issued: 0, ttlHours: 1 })).toBe(vectors.epochMs + 3600000);
  });
  it('refuses bad counts, reserved bits, suite, lengths and empty or overflowing intervals', () => {
    for (const [i, value] of [
      [0, 0x21],
      [0, 0x12],
      [2, 1],
      [2, 8],
      [2, 255],
      [6, 0],
      [22, 20],
      [23, 0],
      [23, 255],
    ] as const) {
      const raw = one.slice();
      raw[i] = value;
      expect(() => parseTagRecord(raw)).toThrow(TagRecordError);
      expect(tryParseTagRecord(raw)).toBeNull();
    }
    for (const raw of [
      one.slice(1),
      one.slice(0, -1),
      new Uint8Array([...one, 0]),
      new Uint8Array(138),
    ])
      expect(tryParseTagRecord(raw)).toBeNull();
    expect(() => encodeTagRecord(largest, new Uint8Array(63))).toThrow();
  });
  it('rejects unsorted, duplicate or ambiguous units and out-of-range integers before signing', () => {
    const base = largest.entries[0]!;
    for (const entries of [
      [],
      [...largest.entries, base],
      [base, base],
      [base, { ...base, product: 24 }],
      [base, { ...base, unit: 0 }],
      [{ ...base, unit: 65536 }],
      [{ ...base, catalog: 256 }],
      [{ ...base, product: -1 }],
      [{ ...base, startHours: 255, durationHours: 1 }],
    ]) {
      expect(() => encodeRecordBody({ ...largest, entries })).toThrow(TagRecordError);
    }
    for (const bad of [
      { handle: 'a' },
      { alg: 2 },
      { kid: 256 },
      { issued: -1 },
      { ttlHours: 1.5 },
      { serial: 65536 },
    ])
      expect(() => encodeRecordBody({ ...largest, ...bad })).toThrow();
    const cross: TagRecordHeader = { ...largest, entries: [base, { ...base, catalog: 2 }] };
    expect(encodeRecordBody(cross)).toHaveLength(31);
    const duplicate = encodeTagRecord(cross, largest.sig);
    duplicate[24] = 1;
    expect(tryParseTagRecord(duplicate)).toBeNull();
  });
});
