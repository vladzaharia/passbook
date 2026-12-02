import { describe, expect, it } from 'vitest';
import vectors from '../../test/vectors/tag-record.json';
import {
  bytesToHex,
  encodeTagRecord,
  hexToBytes,
  issuedFromMs,
  issuedToMs,
  parseTagRecord,
  recordExpiresMs,
  recordFromBase64Url,
  recordToBase64Url,
  TagRecordError,
  tryParseTagRecord,
} from './tag-record.ts';

const parsable = vectors.records.filter(
  (r) => r.expect !== 'malformed' && !r.name.startsWith('tampered'),
);

describe('tag record codec vectors', () => {
  it.each(parsable.map((r) => [r.name, r] as const))('parses and re-encodes %s', (_n, r) => {
    const rec = parseTagRecord(hexToBytes(r.bytes));
    expect(bytesToHex(rec.body)).toBe(r.signedInput.slice(-rec.body.length * 2));
    expect(bytesToHex(encodeTagRecord(rec, rec.sig))).toBe(r.bytes);
  });

  it.each(vectors.refusals.map((r) => [r.name, r] as const))('refuses %s', (_n, r) => {
    const bytes = hexToBytes(r.bytes);
    expect(() => parseTagRecord(bytes)).toThrow(TagRecordError);
    expect(tryParseTagRecord(bytes)).toBeNull();
    let code = '';
    try {
      parseTagRecord(bytes);
    } catch (e) {
      code = (e as TagRecordError).code;
    }
    expect(code).toBe(r.code);
  });

  it('reads the fields of the eight-handle person record', () => {
    const r = vectors.records.find((x) => x.name === 'eight handles');
    const rec = parseTagRecord(hexToBytes(r?.bytes ?? ''));
    expect(rec).toMatchObject({
      version: 1,
      alg: 1,
      kid: 3,
      scope: 'person',
      ttlDays: 90,
      serial: 7,
      issued: 1_000_000,
    });
    expect(rec.handles).toHaveLength(8);
  });

  it('keeps time in minutes since the epoch', () => {
    expect(issuedToMs(0)).toBe(vectors.epochMs);
    expect(issuedFromMs(issuedToMs(1234))).toBe(1234);
    expect(recordExpiresMs({ issued: 0, ttlDays: 30 })).toBe(vectors.epochMs + 30 * 86_400_000);
  });

  it('round-trips base64url', () => {
    const bytes = hexToBytes(vectors.records[0]?.bytes ?? '');
    expect(recordFromBase64Url(recordToBase64Url(bytes))).toEqual(bytes);
  });
});
