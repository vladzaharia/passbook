import { describe, expect, it } from 'vitest';
import vectors from '../../test/vectors/tag-record-read.json';
import { TagReadSchema } from './contracts/nfc-tag-read.ts';
import {
  canReadRecord,
  RecordReadFeaturesSchema,
  TAG_READ_E105,
  TAG_READ_RECORD,
} from './contracts/tag-record-capture.ts';
import { hexToBytes } from './tag-record.ts';
import { captureE105, captureType2 } from './tag-record-capture.ts';
import { recordReadMismatches } from './tag-record-read-vectors.ts';

const good = vectors.find((v) => v.name === 'record 1')!;
const uri = 'https://passbook.mobile/t/abcdefghijklmnopqrstuv';
const tag = {
  source: 'native',
  uid: '04123456789abc',
  tech: 'a',
  type: 'type2',
  ndef: { type: 'U', value: uri },
  record: captureType2(hexToBytes(good.hex)),
};
describe('signed record evidence', () => {
  it('keeps a complete read distinct from a verified read', () => {
    expect(recordReadMismatches(vectors)).toEqual([]);
    const altered = vectors.find((v) => v.name === 'present but unverified signature')!;
    expect(captureType2(hexToBytes(altered.hex)).state).toBe('present');
  });
  it('never promotes a writing or Type 2 reader to an E105 reader', () => {
    expect(canReadRecord(['tagWriteRecord'], 'type2')).toBe(false);
    expect(canReadRecord([TAG_READ_RECORD], 'e105')).toBe(false);
    expect(canReadRecord([TAG_READ_E105], 'type2')).toBe(false);
    expect(canReadRecord([TAG_READ_RECORD], 'type2')).toBe(true);
    expect(RecordReadFeaturesSchema.safeParse([TAG_READ_E105, TAG_READ_E105]).success).toBe(false);
  });
  it('needs the observed UID, matching technology and an intact Basic link', () => {
    expect(TagReadSchema.parse(tag)).toEqual(tag);
    for (const bad of [
      { uid: undefined },
      { uid: '08001122' },
      { uidRandom: true },
      { incomplete: true },
      { source: 'keyboard' },
      { source: 'webnfc' },
      { type: 'unknown' },
      { tech: 'isodep' },
      { ndef: undefined },
      { ndef: { type: 'U', value: `${uri}?p=bad` } },
    ])
      expect(TagReadSchema.safeParse({ ...tag, ...bad }).success).toBe(false);
  });
  it('requires a positive product identification for E105', () => {
    const file = vectors.find((v) => v.name === 'padded')!;
    const read = {
      ...tag,
      tech: 'isodep',
      type: 'type4',
      chip: 'NTAG 424 DNA',
      ndef: undefined,
      record: captureE105(hexToBytes(file.hex)),
    };
    expect(TagReadSchema.safeParse(read).success).toBe(true);
    expect(TagReadSchema.safeParse({ ...read, chip: undefined }).success).toBe(false);
  });
  it('forces malformed data onto the incomplete path instead of allowing a UID scan', () => {
    for (const v of vectors.filter((v) => !['present', 'absent'].includes(v.state))) {
      const record = { state: v.state, location: v.location };
      expect(TagReadSchema.safeParse({ ...tag, record }).success).toBe(false);
      expect(TagReadSchema.safeParse({ ...tag, record, incomplete: true }).success).toBe(true);
    }
  });
  it('accepts no partial prefix of a two-record message or 128-byte E105 file as complete evidence', () => {
    for (const name of ['record 1', 'record 8', 'padded']) {
      const v = vectors.find((x) => x.name === name)!;
      const frame = hexToBytes(v.hex);
      const read = v.location === 'type2' ? captureType2 : captureE105;
      for (let i = 1; i < frame.length; i++)
        expect(['present', 'absent']).not.toContain(read(frame.slice(0, i)).state);
    }
  });
});
