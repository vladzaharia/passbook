import { describe, expect, it } from 'vitest';
import vectors from '../../../test/vectors/tag-record.json';
import { hexToBytes, recordToBase64Url } from '../tag-record.ts';
import { TagReadSchema } from './nfc-tag-read.ts';
import { TagWriteStartedSchema } from './nfc-tag-writes.ts';
import { TagProgramOpSchema } from './tag-program-bridge.ts';
import {
  chooseFollowComplete,
  RosterKeySchema,
  RosterSubjectSchema,
  ScanChooseSchema,
  TagChooseSecondsSchema,
  TagRecordBytesSchema,
  TagRecordMaxAgeSchema,
  TagRecordRefSchema,
} from './tag-records.ts';

const eight = vectors.records.find((r) => r.name === 'eight handles');
const b64 = recordToBase64Url(hexToBytes(eight?.bytes ?? ''));
const id = '0192f0a0-0000-7000-8000-00000000a001';
const hex = (n: number) => 'ab'.repeat(n);

describe('tag record contracts', () => {
  it('accepts the largest record as base64url and nothing else', () => {
    expect(TagRecordBytesSchema.safeParse(b64).success).toBe(true);
    expect(TagRecordBytesSchema.safeParse('not base64!').success).toBe(false);
    expect(TagRecordBytesSchema.safeParse('A'.repeat(201)).success).toBe(false);
  });

  it('carries a record on a read, but never on a typed UID', () => {
    const read = { uid: '04a1b2c3d4e5f6', tech: 'a', record: b64 };
    expect(TagReadSchema.safeParse({ ...read, source: 'native' }).success).toBe(true);
    expect(TagReadSchema.safeParse({ ...read, source: 'keyboard' }).success).toBe(false);
  });

  it('returns a record ref on write start', () => {
    expect(TagRecordRefSchema.safeParse({ bytes: b64, id: hex(16) }).success).toBe(true);
    expect(TagRecordRefSchema.safeParse({ bytes: b64, id: 'xx' }).success).toBe(false);
    const started = {
      id,
      tier: 'basic',
      expiresAt: 1,
      payload: null,
      lock: 'none',
      password: null,
    };
    expect(TagWriteStartedSchema.safeParse(started).success).toBe(true);
    expect(
      TagWriteStartedSchema.safeParse({ ...started, record: { bytes: b64, id: hex(16) } }).success,
    ).toBe(true);
  });

  it('shapes roster keys and subjects', () => {
    const x = recordToBase64Url(hexToBytes(vectors.testKey.publicKey));
    expect(x).toHaveLength(87);
    expect(RosterKeySchema.safeParse({ kid: 3, use: 'sign', alg: 1, x }).success).toBe(true);
    expect(RosterKeySchema.safeParse({ kid: 256, use: 'sign', alg: 1, x }).success).toBe(false);
    const subject = { k: hex(16), r: hex(8), until: 5, p: [{ h: hex(16), t: 0 }] };
    expect(RosterSubjectSchema.safeParse(subject).success).toBe(true);
    expect(RosterSubjectSchema.safeParse({ ...subject, extra: 1 }).success).toBe(false);
  });

  it('shapes the choose outcome and its follow-up', () => {
    const choose = {
      kind: 'choose',
      scanId: id,
      candidates: [
        { index: 0, templateName: 'Day pass' },
        { index: 1, templateName: 'Member' },
      ],
      autoPickAt: 10,
    };
    expect(ScanChooseSchema.safeParse(choose).success).toBe(true);
    expect(
      ScanChooseSchema.safeParse({ ...choose, candidates: choose.candidates.slice(0, 1) }).success,
    ).toBe(false);
    expect(chooseFollowComplete({})).toBe(true);
    expect(chooseFollowComplete({ chooseOf: id, choice: 0 })).toBe(true);
    expect(chooseFollowComplete({ chooseOf: id })).toBe(false);
  });

  it('limits the two settings to their steps', () => {
    for (const s of [0, 3, 5, 10]) expect(TagChooseSecondsSchema.safeParse(s).success).toBe(true);
    expect(TagChooseSecondsSchema.safeParse(4).success).toBe(false);
    for (const m of [30, 120, 480, 1440])
      expect(TagRecordMaxAgeSchema.safeParse(m).success).toBe(true);
    expect(TagRecordMaxAgeSchema.safeParse(60).success).toBe(false);
  });

  it('allows a B record in a native write', () => {
    const op = (value: string) => ({
      op: 'tagWrite',
      id,
      session: id,
      ndef: [{ type: 'B', value }],
      lock: 'none',
    });
    expect(TagProgramOpSchema.safeParse(op(b64)).success).toBe(true);
    expect(TagProgramOpSchema.safeParse(op('not base64!')).success).toBe(false);
  });
});
