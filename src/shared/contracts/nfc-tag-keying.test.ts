import { createDecipheriv, createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { TAG_KEY_COPY } from '../copy/tag-job-errors.ts';
import { CreateTagJobSchema, TAG_JOB_ERROR_CODES, TagJobSchema } from './nfc-tag-jobs-core.ts';
import {
  TagJobKeyingSchema,
  TagJobKeyingStartSchema,
  TagJobProgramResultSchema,
  TagJobProgramStartSchema,
  TagWriteSourceSchema,
} from './nfc-tag-jobs-device.ts';
import { CreateTagKeysetSchema, TagKeysetSchema } from './nfc-tag-keysets.ts';
import { parseTagHold } from './nfc-tag-writes.ts';
import { RetireTagsSchema, TagListQuerySchema, TagSchema } from './nfc-tags.ts';
import { isApduAllowed, transportAllows } from './reader-bridge.ts';

const id = '0191a2b3-c4d5-7e6f-8a9b-0c1d2e3f4a5b';
const dev = { deviceId: id };
const ok = (v: unknown) => CreateTagJobSchema.safeParse(v).success;

describe('CreateTagJobSchema kinds', () => {
  it('takes key jobs: spares-like, or one for a pass', () => {
    expect(ok({ ...dev, kind: 'key', count: 10 })).toBe(true);
    expect(ok({ ...dev, kind: 'key' })).toBe(true);
    expect(ok({ ...dev, kind: 'key', keysetId: id })).toBe(true);
    expect(ok({ ...dev, kind: 'key', passId: id, binding: 'pass' })).toBe(true);
    expect(ok({ ...dev, kind: 'key', passId: id, binding: 'pass', count: 1 })).toBe(true);
  });
  it('refuses the key shapes that do not hold', () => {
    expect(ok({ ...dev, kind: 'key', tagId: id })).toBe(false);
    expect(ok({ ...dev, kind: 'key', passId: id })).toBe(false);
    expect(ok({ ...dev, kind: 'key', binding: 'pass' })).toBe(false);
    expect(ok({ ...dev, kind: 'key', passId: id, binding: 'pass', count: 2 })).toBe(false);
    expect(ok({ ...dev, kind: 'key', lock: 'password' })).toBe(false);
    expect(ok({ ...dev, kind: 'key', count: 0 })).toBe(false);
  });
  it('leaves the old kinds as they were, and refuses a keyset on them', () => {
    expect(ok({ ...dev, kind: 'write', passId: id })).toBe(true);
    expect(ok({ ...dev, kind: 'spares', count: 5 })).toBe(true);
    expect(ok({ ...dev, kind: 'rekey', tagId: id })).toBe(true);
    expect(ok({ ...dev, kind: 'write', passId: id, keysetId: id })).toBe(false);
    expect(ok({ ...dev, kind: 'spares', count: 5, keysetId: id })).toBe(false);
    expect(ok({ ...dev, kind: 'rekey', tagId: id, keysetId: id })).toBe(false);
    expect(ok({ ...dev, kind: 'rekey' })).toBe(false);
    expect(ok({ ...dev, kind: 'rekey', tagId: id, passId: id })).toBe(false);
    expect(ok({ ...dev, kind: 'spares', count: 5, tagId: id })).toBe(false);
    expect(ok({ ...dev, kind: 'nope' })).toBe(false);
  });
  it('adds the keyset and the codes', () => {
    expect(TagJobSchema.shape.keysetId.safeParse(null).success).toBe(true);
    for (const c of [
      'TAG_KEY_LIVE_ONLY',
      'TAG_KEYSET_REQUIRED',
      'TAG_DEVICE_CANNOT_KEY',
      'TAG_KEY_CAP_REACHED',
    ])
      expect(TAG_JOB_ERROR_CODES).toContain(c);
  });
});

describe('device keying shapes', () => {
  const start = {
    idem: 'idem-0001',
    uid: '04A1B2C3D4E580',
    version: '00'.repeat(28),
    sig: '00'.repeat(56),
  };
  it('needs the transport on a keying start and nothing extra', () => {
    expect(TagJobKeyingStartSchema.safeParse({ ...start, transport: 'builtin' }).success).toBe(
      true,
    );
    expect(TagJobKeyingStartSchema.safeParse(start).success).toBe(false);
    expect(
      TagJobKeyingStartSchema.safeParse({ ...start, transport: 'usb', auth1: '00' }).success,
    ).toBe(false);
    expect(TagJobKeyingSchema.safeParse({ holdId: id, expiresAt: 5 }).success).toBe(true);
  });
  it('takes a keying id on the program start and the result without scope', () => {
    const p = {
      jobId: id,
      uid: start.uid,
      version: start.version,
      sig: start.sig,
      auth1: '00'.repeat(16),
      idem: 'idem-0001',
    };
    expect(TagJobProgramStartSchema.safeParse(p).success).toBe(true);
    expect(TagJobProgramStartSchema.safeParse({ ...p, keyingId: id }).success).toBe(true);
    expect(TagJobProgramStartSchema.safeParse({ ...p, scope: 'pass' }).success).toBe(false);
    expect(TagJobProgramResultSchema.shape.jobId).toBeDefined();
    expect(TagWriteSourceSchema.shape.keying).toBeDefined();
  });
});

describe('hold bind, keysets, tags', () => {
  const hold = {
    id,
    intent: 'write',
    uid: '04A1B2C3D4E580',
    lock: 'none',
    expiresAt: 5,
    state: 'started',
  };
  const bind = { challenge: '00'.repeat(16), part2Sha256: '11'.repeat(32) };
  it('takes a bind only whole and with a purpose', () => {
    const p = (h: object) => parseTagHold({ ...hold, ...h }) !== null;
    expect(p({ purpose: 'blank', ...bind })).toBe(true);
    expect(p({ purpose: 'rekey', ...bind })).toBe(true);
    expect(p({ purpose: 'blank' })).toBe(true);
    expect(p({})).toBe(true);
    expect(p({ purpose: 'blank', challenge: bind.challenge })).toBe(false);
    expect(p({ purpose: 'blank', part2Sha256: bind.part2Sha256 })).toBe(false);
    expect(p(bind)).toBe(false);
    expect(p({ purpose: 'x' })).toBe(false);
  });
  const keyset = {
    id,
    name: 'k',
    slug: 'abcd1234',
    diversify: true,
    perTag: false,
    createdAt: 1,
    disabledAt: null,
  };
  it('marks a page-keying keyset, absent means false', () => {
    expect(TagKeysetSchema.parse(keyset).pageKeying).toBeUndefined();
    expect(TagKeysetSchema.parse({ ...keyset, pageKeying: true }).pageKeying).toBe(true);
    expect(
      CreateTagKeysetSchema.safeParse({ name: 'k', generate: true, pageKeying: true }).success,
    ).toBe(true);
    expect(
      CreateTagKeysetSchema.safeParse({
        name: 'k',
        perTag: true,
        metaKey: '0'.repeat(32),
        pageKeying: true,
      }).success,
    ).toBe(false);
  });
  it('lists by keyedBy and retires by keyedBy or ids', () => {
    expect(TagListQuerySchema.safeParse({ keyedBy: id }).success).toBe(true);
    expect(RetireTagsSchema.safeParse({ keyedBy: id }).success).toBe(true);
    expect(RetireTagsSchema.safeParse({ tagIds: [id] }).success).toBe(true);
    expect(RetireTagsSchema.safeParse({ tagIds: [] }).success).toBe(false);
    expect(RetireTagsSchema.safeParse({ keyedBy: id, tagIds: [id] }).success).toBe(false);
    expect(RetireTagsSchema.safeParse({}).success).toBe(false);
    expect(TagSchema.shape.keyedBy.safeParse(undefined).success).toBe(true);
    expect(TagSchema.shape.keyedBy.safeParse({ via: 'device', at: 1 }).success).toBe(true);
    expect(TagSchema.shape.keyedBy.safeParse({ via: 'x', at: 1 }).success).toBe(false);
  });
});

describe('key transports and keyless reads', () => {
  it('never keys over Bluetooth', () => {
    expect(transportAllows('key', 'builtin')).toBe(true);
    expect(transportAllows('key', 'usb')).toBe(true);
    expect(transportAllows('key', 'bluetooth')).toBe(false);
    expect(transportAllows('write', 'bluetooth')).toBe(true);
    expect(transportAllows('program', 'bluetooth')).toBe(false);
  });
  it('allows the version and signature reads under read, never 90 71', () => {
    expect(isApduAllowed('9060000000', 'read', { passThrough: true })).toBe(true);
    expect(isApduAllowed('903C0000010000', 'read', { passThrough: true })).toBe(true);
    expect(isApduAllowed('90AF000000', 'read', { passThrough: true })).toBe(false);
    expect(isApduAllowed('90AF000000', 'read', { passThrough: true, versionPending: true })).toBe(
      true,
    );
    expect(isApduAllowed('9071000002000000', 'read', { passThrough: true })).toBe(false);
  });
  it('words the keying codes', () => {
    for (const c of [
      'TAG_KEYSET_REQUIRED',
      'TAG_DEVICE_CANNOT_KEY',
      'TAG_KEY_LIVE_ONLY',
      'TAG_KEY_CAP_REACHED',
    ] as const)
      expect(TAG_KEY_COPY[c]?.length).toBeGreaterThan(5);
  });
});

interface LiftCase {
  name: string;
  hold: null | {
    purpose: string;
    uid: string;
    challenge: string | null;
    part2Sha256: string | null;
    deadlineMs: number;
  };
  transport: string;
  sessionUid: string;
  nowMs: number;
  frames: { apdu: string; response: string; expect: 'challenge' | 'sent' | 'refused' }[];
}
const dec = (h: Buffer) => {
  const d = createDecipheriv('aes-128-cbc', Buffer.alloc(16), Buffer.alloc(16));
  d.setAutoPadding(false);
  return Buffer.concat([d.update(h), d.final()]);
};
const isZeroKey = (challenge: Buffer, part2: Buffer) => {
  const b = dec(challenge);
  const r = dec(part2);
  return r.subarray(16).equals(Buffer.concat([b.subarray(1), b.subarray(0, 1)]));
};
/** The rule the vector note states, as the shells copy it. */
function run(c: LiftCase): string[] {
  const out: string[] = [];
  let stored: Buffer | null = null;
  let spent = false;
  for (const s of c.frames) {
    const a = Buffer.from(s.apdu, 'hex');
    const r = Buffer.from(s.response, 'hex');
    if (a[1] === 0x71 && r.length === 18 && r[16] === 0x91 && r[17] === 0xaf) {
      stored = r.subarray(0, 16);
      out.push('challenge');
      continue;
    }
    const part2 = a.length === 37 || a.length === 38 ? a.subarray(5, 37) : null;
    if (!stored || !part2 || a[0] !== 0x90 || a[1] !== 0xaf || !isZeroKey(stored, part2)) {
      out.push('sent');
      continue;
    }
    const h = c.hold;
    const lift =
      h !== null &&
      !spent &&
      h.purpose === 'blank' &&
      h.uid === c.sessionUid &&
      h.challenge?.toUpperCase() === stored.toString('hex').toUpperCase() &&
      h.part2Sha256?.toLowerCase() === createHash('sha256').update(part2).digest('hex') &&
      transportAllows('key', c.transport) &&
      c.nowMs < h.deadlineMs;
    if (lift) spent = true;
    out.push(lift ? 'sent' : 'refused');
    if (!lift) break;
  }
  return out;
}

describe('ev2-zero-key-lift vectors', () => {
  const v = JSON.parse(readFileSync('test/vectors/ev2-zero-key-lift.json', 'utf8')) as {
    cases: LiftCase[];
  };
  it('has the send and the refusal cases', () => {
    expect(v.cases.length).toBeGreaterThanOrEqual(10);
  });
  for (const c of v.cases)
    it(c.name, () => {
      const want = c.frames.map((f) => f.expect);
      const got = run(c);
      expect(got).toEqual(want.slice(0, got.length));
      expect(got.length).toBe(
        want.indexOf('refused') < 0 ? want.length : want.indexOf('refused') + 1,
      );
    });
});
