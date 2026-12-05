import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  HoldIdSchema,
  parseTagHold,
  TAG_HOLD_FEATURE,
  TAG_HOLD_UID_HEADER,
  TAG_HOLD_MAX_WINDOW_MS,
  TagHoldSchema,
  tagHoldPath,
  verifyTagHold,
} from './nfc-tag-writes.ts';
import { READER_HOLD_FEATURE, ReaderEventSchema, ReaderOpSchema } from './reader-bridge.ts';
import { TagProgramEventSchema, TagProgramOpSchema } from './tag-program-bridge.ts';

interface Vectors {
  cases: {
    name: string;
    now: number;
    want: { id: string; intent: 'write' | 'program'; uid: string };
    hold?: unknown;
    body?: unknown;
    status?: number;
    expect: unknown;
  }[];
}
const vectors = JSON.parse(readFileSync('test/vectors/tag-hold.json', 'utf8')) as Vectors;
const hold = {
  id: 'h1',
  intent: 'write',
  uid: '04A1B2C3D4E580',
  lock: 'password',
  expiresAt: 5,
  state: 'started',
} as const;

describe('TagHoldSchema', () => {
  it('parses a live hold and refuses unknown fields, other states and locks', () => {
    expect(TagHoldSchema.safeParse(hold).success).toBe(true);
    expect(TagHoldSchema.safeParse({ ...hold, chip: 'NTAG213' }).success).toBe(true);
    expect(TagHoldSchema.safeParse({ ...hold, intent: 'program', purpose: 'rekey' }).success).toBe(
      true,
    );
    expect(TagHoldSchema.safeParse({ ...hold, purpose: 'rekey' }).success).toBe(false);
    expect(TagHoldSchema.safeParse({ ...hold, extra: 1 }).success).toBe(false);
    expect(TagHoldSchema.safeParse({ ...hold, state: 'completed' }).success).toBe(false);
    expect(TagHoldSchema.safeParse({ ...hold, lock: 'forever' }).success).toBe(false);
    expect(TagHoldSchema.safeParse({ ...hold, intent: 'read' }).success).toBe(false);
    expect(TagHoldSchema.safeParse({ ...hold, uid: 'zz' }).success).toBe(false);
  });
  it('names the hold path and caps the window at five minutes', () => {
    expect(tagHoldPath('abc')).toBe('/scan/tags/writes/abc/hold');
    expect(TAG_HOLD_UID_HEADER).toBe('x-tag-uid');
    expect(tagHoldPath('a/b')).toBe('/scan/tags/writes/a%2Fb/hold');
    expect(TAG_HOLD_MAX_WINDOW_MS).toBe(300_000);
  });
});

describe('verifyTagHold vectors', () => {
  for (const c of vectors.cases) {
    it(c.name, () => {
      const parsed =
        c.status !== undefined && c.status !== 200 ? null : parseTagHold(c.hold ?? c.body);
      const verdict = parsed
        ? verifyTagHold(parsed, c.want, c.now)
        : { ok: false, code: 'HOLD_UNVERIFIED' };
      const want = c.expect as Record<string, unknown>;
      expect(verdict).toEqual(want);
    });
  }
});

const HID = '0191a2b3-c4d5-7e6f-8a9b-0c1d2e3f4a5b';

describe('hold ids and features', () => {
  it('takes only UUIDv7 hold ids and names the features', () => {
    expect(HoldIdSchema.safeParse(HID).success).toBe(true);
    for (const bad of ['h', '..', '0191a2b3-c4d5-4e6f-8a9b-0c1d2e3f4a5b', `${HID}/x`])
      expect(HoldIdSchema.safeParse(bad).success).toBe(false);
    expect(TAG_HOLD_FEATURE).toBe('tagHold');
    expect(READER_HOLD_FEATURE).toBe('readerHold');
  });
});

describe('tagSessionHold bridge', () => {
  const op = {
    op: 'tagSessionHold',
    id: 'a',
    session: 's',
    hold: HID,
    expiresAt: 5,
    intent: 'write',
  };
  it('needs session, hold, expiry and a write or program intent', () => {
    expect(TagProgramOpSchema.safeParse(op).success).toBe(true);
    expect(TagProgramOpSchema.safeParse({ ...op, intent: 'program' }).success).toBe(true);
    expect(TagProgramOpSchema.safeParse({ ...op, intent: 'read' }).success).toBe(false);
    for (const k of ['session', 'hold', 'expiresAt', 'id'])
      expect(TagProgramOpSchema.safeParse({ ...op, [k]: undefined }).success).toBe(false);
  });
  it('replies with the verified lock or a refusal code', () => {
    const ok = {
      event: 'tagSessionHold',
      id: 'a',
      session: 's',
      intent: 'write',
      lock: 'none',
      expiresAt: 5,
    };
    expect(TagProgramEventSchema.safeParse(ok).success).toBe(true);
    expect(TagProgramEventSchema.safeParse({ ...ok, lock: 'x' }).success).toBe(false);
    for (const code of [
      'HOLD_UNVERIFIED',
      'HOLD_UID_MISMATCH',
      'HOLD_INTENT_MISMATCH',
      'HOLD_EXPIRED',
      'SESSION_NOT_READ',
    ])
      expect(
        TagProgramEventSchema.safeParse({ event: 'tagHoldFailed', id: 'a', session: 's', code })
          .success,
      ).toBe(true);
    expect(
      TagProgramEventSchema.safeParse({
        event: 'tagHoldFailed',
        id: 'a',
        session: 's',
        code: 'OTHER',
      }).success,
    ).toBe(false);
  });
});

describe('readerArm on the present card', () => {
  const arm = { op: 'readerArm', reader: 'r-1', intent: 'write', hold: HID, expiresAt: 5 };
  it('takes an optional session on write and program', () => {
    expect(ReaderOpSchema.safeParse(arm).success).toBe(true);
    expect(ReaderOpSchema.safeParse({ ...arm, session: 'c1' }).success).toBe(true);
    expect(ReaderOpSchema.safeParse({ ...arm, intent: 'program', session: 'c1' }).success).toBe(
      true,
    );
  });
  it('answers readerHold or readerHoldFailed', () => {
    const ok = {
      event: 'readerHold',
      reader: 'r-1',
      intent: 'write',
      lock: 'permanent',
      expiresAt: 5,
    };
    expect(ReaderEventSchema.safeParse(ok).success).toBe(true);
    expect(ReaderEventSchema.safeParse({ ...ok, session: 'c1' }).success).toBe(true);
    expect(
      ReaderEventSchema.safeParse({
        event: 'readerHoldFailed',
        reader: 'r-1',
        code: 'HOLD_EXPIRED',
      }).success,
    ).toBe(true);
    expect(
      ReaderEventSchema.safeParse({ event: 'readerHoldFailed', reader: 'r-1', code: 'nope' })
        .success,
    ).toBe(false);
  });
});
