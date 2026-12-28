import { describe, expect, it } from 'vitest';
import vectors from '../../test/vectors/tag-record.json';
import { encodeTagRecord, hexToBytes, parseTagRecord } from './tag-record.ts';
import {
  e105File,
  maxRecordEntries,
  payloadBytes,
  type RecordLayout,
  readE105,
  recordFits,
  type2UserBytes,
  uriRecordBytes,
} from './tag-record-fit.ts';

const layout: RecordLayout = {
  chip: 'ntag213',
  availableBytes: 144,
  preservedBytes: 5,
  linkBytes: 45,
};
describe('physical storage', () => {
  it('counts the actual link, protected prefix, short TNF record and terminator', () => {
    expect(uriRecordBytes('https://passbook.mobile/t/0123456789ABCDEFGHIJKL')).toBe(45);
    expect(payloadBytes(1)).toBe(88);
    expect(payloadBytes(8)).toBe(137);
    expect(maxRecordEntries(layout)).toBe(1);
    for (const change of [
      { availableBytes: 143 },
      { preservedBytes: 6 },
      { linkBytes: 46 },
      { availableBytes: undefined },
      { preservedBytes: undefined },
    ]) {
      expect(recordFits({ ...layout, ...change }, 1)).toBe(false);
    }
    const large = { ...layout, chip: 'ntag215' as const };
    expect(recordFits({ ...large, availableBytes: 150 }, 2)).toBe(false);
    expect(recordFits({ ...large, availableBytes: 151 }, 2)).toBe(true);
    const eight = { ...large, preservedBytes: 0 };
    expect(recordFits({ ...eight, availableBytes: 187 }, 8)).toBe(false);
    expect(recordFits({ ...eight, availableBytes: 188 }, 8)).toBe(true);
    expect(recordFits({ ...large, availableBytes: 192 }, 8)).toBe(false);
    expect(recordFits({ ...large, availableBytes: 193 }, 8)).toBe(true);
    expect(maxRecordEntries({ ...large, availableBytes: 504 })).toBe(8);
    expect(recordFits({ ...large, availableBytes: 504 }, 9)).toBe(false);
    expect(type2UserBytes('ntag213')).toBe(144);
    expect(recordFits({ ...layout, chip: 'mf0ul11' }, 1)).toBe(false);
    expect(() => uriRecordBytes(`https://${'x'.repeat(260)}`)).toThrow();
    for (const count of [0, 1.5, 9]) expect(recordFits(layout, count)).toBe(false);
  });
  it('accounts for the four-byte length header on a longer Type 2 message', () => {
    const long: RecordLayout = {
      chip: 'ntag216',
      preservedBytes: 0,
      linkBytes: 164,
      availableBytes: 259,
    };
    expect(recordFits(long, 1)).toBe(false);
    expect(recordFits({ ...long, availableBytes: 260 }, 1)).toBe(true);
  });
  it('limits the separate 424 file to six entries with exact, zero-filled padding', () => {
    const max = parseTagRecord(hexToBytes(vectors.records[1]!.bytes));
    expect(maxRecordEntries({ chip: 'ntag424' })).toBe(6);
    expect(recordFits({ chip: 'ntag424', linkBytes: 85 }, 1)).toBe(false);
    const raw = encodeTagRecord({ ...max, entries: max.entries.slice(0, 6) }, max.sig);
    expect(raw.length).toBe(123);
    const file = e105File(raw);
    expect(file).toHaveLength(128);
    expect(file.slice(123)).toEqual(new Uint8Array(5));
    expect(readE105(file)).toEqual(raw);
    expect(() => e105File(encodeTagRecord(max, max.sig))).toThrow();
    expect(() => readE105(file.slice(0, 127))).toThrow();
    file[127] = 1;
    expect(() => readE105(file)).toThrow();
    file[2] = 6;
    expect(() => readE105(file)).toThrow();
  });
});
