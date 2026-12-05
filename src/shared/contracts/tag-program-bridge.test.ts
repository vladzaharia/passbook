import { describe, expect, it } from 'vitest';
import {
  TAG_WRITE_FEATURE,
  TagProgramEventSchema,
  TagProgramOpSchema,
} from './tag-program-bridge.ts';

const tag = { uid: 'E0040100A1B2C3D4', tech: 'v', type: 'type5', source: 'native' } as const;
const base = { op: 'tagSession', id: 'a', prompt: 'Hold the tag', timeoutMs: 20_000 } as const;
const op = (o: unknown) => TagProgramOpSchema.safeParse(o);
const event = (e: unknown) => TagProgramEventSchema.safeParse(e).success;

describe('tagSession op', () => {
  it('defaults to read and needs no hold', () => {
    const parsed = op(base);
    expect(parsed.success && parsed.data).toMatchObject({ intent: 'read' });
  });

  it('needs a hold and an expiry for write and program', () => {
    for (const intent of ['write', 'program'] as const) {
      expect(op({ ...base, intent }).success).toBe(false);
      expect(op({ ...base, intent, hold: '0191a2b3-c4d5-7e6f-8a9b-0c1d2e3f4a5b' }).success).toBe(
        false,
      );
      expect(op({ ...base, intent, expiresAt: 5 }).success).toBe(false);
      expect(
        op({ ...base, intent, hold: '0191a2b3-c4d5-7e6f-8a9b-0c1d2e3f4a5b', expiresAt: 5 }).success,
      ).toBe(true);
    }
    expect(op({ ...base, intent: 'other' }).success).toBe(false);
  });
});

describe('tagWrite feature', () => {
  it('is named and its ops are bounded', () => {
    expect(TAG_WRITE_FEATURE).toBe('tagWrite');
    const cmd = { op: 'tagCommand', id: 'a', session: 's', frames: ['A204AABBCCDD'] };
    expect(op(cmd).success).toBe(true);
    expect(op({ ...cmd, frames: [] }).success).toBe(false);
    expect(op({ ...cmd, frames: Array(33).fill('30') }).success).toBe(false);
    expect(op({ ...cmd, frames: ['zz'] }).success).toBe(false);
    const write = {
      op: 'tagWrite',
      id: 'a',
      session: 's',
      ndef: [{ type: 'U', value: 'https://passbook.mobile/t/abc' }],
      lock: 'none',
    };
    expect(op(write).success).toBe(true);
    expect(op({ ...write, lock: 'password' }).success).toBe(false);
    expect(op({ ...write, ndef: [] }).success).toBe(false);
  });
});

describe('events', () => {
  it('carries a full TagRead in tagSession and tagWritten, and no bare uid', () => {
    expect(event({ event: 'tagSession', id: 'a', session: 's', tag })).toBe(true);
    expect(event({ event: 'tagSession', id: 'a', session: 's', uid: '04A1B2C3D4E5F6' })).toBe(
      false,
    );
    expect(event({ event: 'tagWritten', id: 'a', session: 's', tag })).toBe(true);
  });

  it('parses command, failure and loss events', () => {
    expect(event({ event: 'tagCommand', id: 'a', session: 's', responses: ['0A'] })).toBe(true);
    expect(
      event({ event: 'tagCommand', id: 'a', session: 's', responses: [], refused: 'APDU_REFUSED' }),
    ).toBe(true);
    for (const code of ['TAG_READ_ONLY', 'TAG_TOO_SMALL', 'TAG_LOST', 'UNSUPPORTED'])
      expect(event({ event: 'tagWriteFailed', id: 'a', session: 's', code })).toBe(true);
    expect(event({ event: 'tagWriteFailed', id: 'a', session: 's', code: 'NOPE' })).toBe(false);
    expect(event({ event: 'tagLost', session: 's' })).toBe(true);
  });
});
