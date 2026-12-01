import { describe, expect, it } from 'vitest';
import {
  TagWriteAbortSchema,
  TagWriteByPassSchema,
  TagWriteCompleteSchema,
  TagWriteDoneSchema,
  TagWriteStartedSchema,
  TagWriteStartSchema,
} from './nfc-tag-writes.ts';

const id = '01890f47-0000-7000-8000-000000000001';
const tag = { uid: 'E0040100A1B2C3D4', tech: 'v', type: 'type5', source: 'native' } as const;
const start = { tag, bind: { passId: id, scope: 'pass' }, idem: 'idem-0001' } as const;

describe('start', () => {
  it('takes an 8-byte read, defaults lock to none and refuses unknown fields', () => {
    const parsed = TagWriteStartSchema.safeParse(start);
    expect(parsed.success && parsed.data.lock).toBe('none');
    expect(TagWriteStartSchema.safeParse({ ...start, extra: 1 }).success).toBe(false);
    expect(TagWriteStartSchema.safeParse({ ...start, lock: 'forever' }).success).toBe(false);
    expect(TagWriteStartSchema.safeParse({ ...start, idem: 'short' }).success).toBe(false);
    expect(TagWriteStartSchema.safeParse({ tag, idem: 'idem-0001' }).success).toBe(false);
  });

  it('the pass route takes the scope in the body and no bind', () => {
    const body = { tag, lock: 'password', idem: 'idem-0001' };
    const parsed = TagWriteByPassSchema.safeParse(body);
    expect(parsed.success && parsed.data.scope).toBe('pass');
    expect(TagWriteByPassSchema.safeParse({ ...body, bind: start.bind }).success).toBe(false);
  });
});

describe('started', () => {
  const started = {
    id,
    tier: 'basic',
    expiresAt: 5,
    payload: { type: 'U', value: 'https://passbook.mobile/t/x' },
    lock: 'password',
    password: { pwd: 'A1B2C3D4', pack: 'AABB' },
  };
  const ok = (o: object) => TagWriteStartedSchema.safeParse({ ...started, ...o }).success;

  it('carries the payload and password plan', () => {
    expect(ok({})).toBe(true);
    expect(ok({ tier: 'link', payload: null, lock: 'none', password: null })).toBe(true);
    expect(ok({ tier: 'other' })).toBe(false);
    expect(ok({ password: { pwd: 'A1B2', pack: 'AABB' } })).toBe(false);
  });
});

describe('complete, done and abort', () => {
  it('complete needs the read-back and the applied lock', () => {
    const body = { readback: tag, lockApplied: 'none' };
    expect(TagWriteCompleteSchema.safeParse(body).success).toBe(true);
    expect(TagWriteCompleteSchema.safeParse({ readback: tag }).success).toBe(false);
    expect(TagWriteCompleteSchema.safeParse({ ...body, extra: 1 }).success).toBe(false);
  });

  it('done is a state, a tier and what bound', () => {
    const done = {
      state: 'completed',
      tier: 'link',
      tag: { id, hint: '7F3A' },
      binding: null,
      refusal: 'TAG_NO_ACCOUNT',
    };
    expect(TagWriteDoneSchema.safeParse(done).success).toBe(true);
    expect(TagWriteDoneSchema.safeParse({ ...done, state: 'bad' }).success).toBe(false);
  });

  it('abort names a reason and an optional code', () => {
    const abort = (o: object) => TagWriteAbortSchema.safeParse(o).success;
    expect(abort({ reason: 'moved', code: 'TAG_READ_ONLY' })).toBe(true);
    expect(abort({ reason: 'moved', code: 'NOPE' })).toBe(false);
    expect(abort({})).toBe(false);
  });
});
