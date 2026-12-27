import { describe, expect, it } from 'vitest';
import vectors from '../../../test/vectors/tag-record.json';
import { hexToBytes, recordToBase64Url } from '../tag-record.ts';
import { TagReadSchema } from './nfc-tag-read.ts';
import { TagWriteStartedSchema } from './nfc-tag-writes.ts';
import { ScanInputSchema } from './scan-act.ts';
import { ScanBatchRequestSchema } from './scan-session.ts';
import { TagProgramOpSchema } from './tag-program-bridge.ts';
import {
  chooseFollowComplete,
  RosterKeySchema,
  RosterSubjectSchema,
  refineChooseOutcome,
  ScanBatchTagSchema,
  ScanChooseSchema,
  ScanRosterTagShape,
  TAG_BATCH_CODE_RE,
  TAG_ROSTER_MAX,
  TagChooseSecondsSchema,
  TagRecordBytesSchema,
  TagRecordMaxAgeSchema,
  TagRecordRefSchema,
} from './tag-records.ts';

const eight = vectors.records.find((r) => r.count === 8);
const b64 = recordToBase64Url(hexToBytes(eight?.bytes ?? ''));
const id = '0192f0a0-0000-7000-8000-00000000a001';
const hex = (n: number) => 'ab'.repeat(n);

describe('tag record contracts', () => {
  it('accepts the largest record as base64url and nothing else', () => {
    expect(TagRecordBytesSchema.safeParse(b64).success).toBe(true);
    for (let entries = 1; entries <= 8; entries++) {
      const value = recordToBase64Url(new Uint8Array(81 + 7 * entries));
      expect(TagRecordBytesSchema.safeParse(value).success).toBe(true);
      expect(TagRecordBytesSchema.safeParse(value.slice(0, -1)).success).toBe(false);
      if (value.length % 4)
        expect(TagRecordBytesSchema.safeParse(`${value.slice(0, -1)}B`).success).toBe(false);
    }
    expect(TagRecordBytesSchema.safeParse('not base64!').success).toBe(false);
    expect(TagRecordBytesSchema.safeParse('A'.repeat(201)).success).toBe(false);
  });

  it('carries a record on a read, but never on a typed UID', () => {
    const read = {
      uid: '04a1b2c3d4e5f6',
      tech: 'a',
      type: 'type2',
      ndef: { type: 'U', value: 'https://passbook.mobile/t/abcdefghijklmnopqrstuv' },
      record: { location: 'type2', state: 'present', bytes: b64 },
    };
    expect(TagReadSchema.safeParse({ ...read, source: 'native' }).success).toBe(true);
    expect(TagReadSchema.safeParse({ ...read, source: 'keyboard' }).success).toBe(false);
  });

  it('returns a record ref on write start', () => {
    expect(TagRecordRefSchema.safeParse({ bytes: b64, id: hex(32) }).success).toBe(true);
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
      TagWriteStartedSchema.safeParse({ ...started, record: { bytes: b64, id: hex(32) } }).success,
    ).toBe(true);
  });

  it('shapes roster keys and subjects', () => {
    const x = recordToBase64Url(hexToBytes(vectors.records[0]?.publicKey ?? ''));
    expect(x).toHaveLength(87);
    expect(RosterKeySchema.safeParse({ kid: 3, use: 'sign', alg: 1, x }).success).toBe(true);
    expect(RosterKeySchema.safeParse({ kid: 256, use: 'sign', alg: 1, x }).success).toBe(false);
    const subject = { k: hex(16), r: hex(32), until: 5, p: [{ h: hex(16), t: 0 }] };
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

  it.each(vectors.chooseFollow.map((c) => [c.name, c] as const))('follow-up: %s', (_n, c) => {
    const input = ScanInputSchema.safeParse({
      tag: { uid: '04a1b2c3d4e5f6', tech: 'a', source: 'native' },
      method: 'nfc',
      ...c.input,
    });
    expect(input.success).toBe(c.ok);
  });

  it.each(vectors.chooseOutcomes.map((c) => [c.name, c] as const))('outcome: %s', (_n, c) => {
    const issues: unknown[] = [];
    refineChooseOutcome(
      {
        kind: c.kind,
        overridable: c.overridable,
        action: c.action ? { id: 'a' } : null,
        reason: 'ambiguous',
        choose: { candidates: c.indexes.map((index) => ({ index })) },
      },
      { addIssue: (i) => issues.push(i) },
    );
    expect(issues.length === 0).toBe(c.ok);
  });

  it('ignores an outcome without choose', () => {
    const issues: unknown[] = [];
    refineChooseOutcome(
      { kind: 'ok', overridable: false, reason: null },
      { addIssue: (i) => issues.push(i) },
    );
    expect(issues).toEqual([]);
  });

  it('allows a null entry hash only on a tag item, and pins the item code', () => {
    const sealed = 'AQ';
    expect(ScanBatchTagSchema.safeParse({ sealed, entryHash: null }).success).toBe(true);
    expect(ScanBatchTagSchema.safeParse({ sealed, entryHash: hex(16) }).success).toBe(true);
    expect(ScanBatchTagSchema.safeParse({ sealed }).success).toBe(false);
    expect(TAG_BATCH_CODE_RE.test(`t:${hex(32)}`)).toBe(true);
    expect(TAG_BATCH_CODE_RE.test('t:-')).toBe(true);
    expect(TAG_BATCH_CODE_RE.test('s:abc')).toBe(false);
    const item = (code: string) => ({
      idempotencyKey: '0192f0a0-0000-7000-8000-00000000d004',
      code,
      method: 'nfc',
      clientTs: 1,
      door: 'refused',
      tag: { sealed, entryHash: null },
    });
    expect(ScanBatchRequestSchema.safeParse({ items: [item('t:-')] }).success).toBe(true);
    for (const change of [
      { door: undefined },
      { method: 'barcode' },
      { override: true },
      { origin: 'identify' },
    ])
      expect(
        ScanBatchRequestSchema.safeParse({ items: [{ ...item('t:-'), ...change }] }).success,
      ).toBe(false);
    expect(ScanBatchRequestSchema.safeParse({ items: [item('abc')] }).success).toBe(false);
  });

  it('bounds roster subjects and checks the key point', () => {
    const subjects = Array.from({ length: TAG_ROSTER_MAX + 1 }, () => ({
      k: hex(16),
      r: hex(32),
      until: 5,
      p: [],
    }));
    expect(ScanRosterTagShape.subjects.safeParse(subjects).success).toBe(false);
    const x = recordToBase64Url(hexToBytes(vectors.records[0]?.publicKey ?? ''));
    const key = { kid: 1, use: 'seal', alg: 1 };
    expect(RosterKeySchema.safeParse({ ...key, x }).success).toBe(true);
    expect(RosterKeySchema.safeParse({ ...key, x: `C${x.slice(1)}` }).success).toBe(false);
    expect(RosterKeySchema.safeParse({ ...key, x: `${x.slice(0, 86)}B` }).success).toBe(false);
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
