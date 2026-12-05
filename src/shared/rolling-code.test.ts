import { describe, expect, it } from 'vitest';
import vectors from '../../test/vectors/rolling-code.json';
import {
  acceptedSteps,
  classifyRollingRead,
  deriveHandle,
  deriveTotpKey,
  formatRollingCode,
  googleRotatingBarcode,
  handleRef,
  markAllows,
  nextMark,
  parseRollingCode,
  periodFor,
  type RollingChannel,
  rollingLeewaySteps,
  rollingWorksUpToS,
  rosterHash,
  stepFor,
  totp,
  verifyRollingValue,
  walletWorksUpToS,
} from './rolling-code';

const fromHex = (h: string) => Uint8Array.from(h.match(/../g) ?? [], (b) => Number.parseInt(b, 16));
const master = fromHex(vectors.masterHex);
const ascii = new TextEncoder().encode('12345678901234567890');
const base = vectors.baseMs;
const key = (c: string) => fromHex(vectors.keys[c as RollingChannel]);
const at = (c: 'G' | 'A' | 'W', delta: number) =>
  vectors.stepsAt[c].find((v) => v.delta === delta)?.value ?? '';

describe('totp core', () => {
  it.each(vectors.rfc6238)('RFC 6238 SHA-1 at $timeS s', async ({ timeS, value }) => {
    expect(await totp(ascii, stepFor(timeS * 1000, 30))).toBe(value);
  });
  it('matches the RFC 6238 published values', async () => {
    expect(await totp(ascii, 1)).toBe('94287082');
  });
});

describe('derivation', () => {
  it('derives the vector handle, ref, keys and roster hash', async () => {
    const handle = await deriveHandle(master, vectors.passId, vectors.seed);
    expect(handle).toBe(vectors.handle);
    expect(handle).toHaveLength(26);
    expect(await handleRef(master, handle)).toBe(vectors.handleRef);
    expect(await rosterHash(handle)).toBe(vectors.rosterHash);
    for (const c of ['G', 'S', 'A', 'W'] as const) {
      expect(
        Buffer.from(await deriveTotpKey(master, vectors.passId, vectors.seed, c)).toString('hex'),
      ).toBe(vectors.keys[c]);
    }
  });
  it('gives G and W different values for the same pass and time', () => {
    expect(vectors.keys.G).not.toBe(vectors.keys.W);
    expect(at('G', 0)).not.toBe(at('W', 0));
  });
});

describe('messages', () => {
  it.each(vectors.messages)('$channel at $nowMs builds, parses and verifies', async (m) => {
    const c = m.channel as RollingChannel;
    expect(formatRollingCode(c, vectors.handle, m.value)).toBe(m.message);
    expect(m.message).toHaveLength(39);
    expect(parseRollingCode(m.message)).toEqual({
      channel: c,
      handle: vectors.handle,
      value: m.value,
    });
    expect(await verifyRollingValue(key(c), c, m.intervalS, m.nowMs, m.value)).toBe(m.step);
  });
  it('refuses another channel value', async () => {
    expect(await verifyRollingValue(key('W'), 'W', 300, base, at('G', 0))).toBeNull();
  });
});

describe('parse', () => {
  it.each(vectors.parse.accept)('accepts %s', (t) => expect(parseRollingCode(t)).not.toBeNull());
  it.each(vectors.parse.refuse)('refuses %j', (t) => expect(parseRollingCode(t)).toBeNull());
  it('never throws on non-strings', () => {
    expect(parseRollingCode(null)).toBeNull();
    expect(parseRollingCode(undefined)).toBeNull();
    expect(parseRollingCode(42)).toBeNull();
  });
});

describe('windows', () => {
  it('floors Apple and non-native Samsung at 1800 s', () => {
    expect(periodFor('A', 60)).toBe(1800);
    expect(periodFor('S', 300)).toBe(1800);
    expect(periodFor('S', 300, { samsungNative: true })).toBe(300);
    expect(periodFor('G', 60)).toBe(60);
    expect(periodFor('W', 60)).toBe(60);
  });
  it('accepts the last 3 Apple periods', () => {
    const cur = stepFor(base, 1800);
    expect(acceptedSteps('A', 300, base)).toEqual([cur, cur - 1, cur - 2]);
  });
  it('derives leeway in whole steps', () => {
    expect(rollingLeewaySteps(60)).toBe(2);
    expect(rollingLeewaySteps(300)).toBe(1);
    expect(rollingLeewaySteps(600)).toBe(1);
    expect(rollingLeewaySteps(1800)).toBe(1);
  });
  describe.each(
    ([60, 300, 600, 1800] as const).flatMap((i) => [
      ['G', i, undefined],
      ['W', i, undefined],
      ['S', i, { samsungNative: true }],
    ]) as [RollingChannel, number, { samsungNative: boolean } | undefined][],
  )('native window on %s at %i s', (channel, interval, opts) => {
    const leeway = rollingLeewaySteps(interval);
    const cur = stepFor(base, interval);
    const key = new Uint8Array(20).fill(7);
    const verify = async (delta: number) =>
      verifyRollingValue(key, channel, interval, base, await totp(key, cur + delta), opts);
    it('lists steps from -leeway to +leeway', () => {
      const steps = acceptedSteps(channel, interval, base, opts);
      expect(steps[0]).toBe(cur - leeway);
      expect(steps.at(-1)).toBe(cur + leeway);
      expect(steps).toHaveLength(2 * leeway + 1);
    });
    it('accepts -leeway and refuses -leeway-1', async () => {
      expect(await verify(-leeway)).toBe(cur - leeway);
      expect(await verify(-leeway - 1)).toBeNull();
    });
    it('accepts +leeway and refuses +leeway+1', async () => {
      expect(await verify(leeway)).toBe(cur + leeway);
      expect(await verify(leeway + 1)).toBeNull();
    });
    it('moves with the step, not the second', () => {
      expect(acceptedSteps(channel, interval, base + interval * 1000 - 1, opts)).toEqual(
        acceptedSteps(channel, interval, base, opts),
      );
      expect(acceptedSteps(channel, interval, base + interval * 1000, opts)[0]).toBe(
        cur - leeway + 1,
      );
    });
  });
  it('keeps non-native S on the last 3 periods of 1800 s', () => {
    const cur = stepFor(base, 1800);
    expect(acceptedSteps('S', 60, base)).toEqual([cur, cur - 1, cur - 2]);
  });
  it('states how long a code works', () => {
    expect([60, 300, 600, 1800].map(rollingWorksUpToS)).toEqual([180, 600, 1200, 3600]);
  });
  it('verifies Apple steps 0 to -2 and refuses -3, -4 and the future', async () => {
    const cur = stepFor(base, 1800);
    for (const d of [0, -1, -2])
      expect(await verifyRollingValue(key('A'), 'A', 300, base, at('A', d))).toBe(cur + d);
    for (const d of [-3, -4])
      expect(await verifyRollingValue(key('A'), 'A', 300, base, at('A', d))).toBeNull();
    expect(await verifyRollingValue(key('A'), 'A', 300, base, at('A', 2))).toBeNull();
  });
});

describe('high-water mark', () => {
  it.each(vectors.marks)('$use step $step mark $mark', ({ use, step, mark, allows }) => {
    expect(markAllows(use as 'access' | 'credential', step, mark)).toBe(allows);
  });
  it('only raises the mark', () => {
    expect(nextMark(7, 5)).toBe(7);
    expect(nextMark(3, 5)).toBe(5);
    expect(nextMark(3, null)).toBe(3);
  });
});

describe('google builder', () => {
  it('builds the rotatingBarcode shape', () => {
    expect(googleRotatingBarcode(vectors.handle, key('G'), 300)).toEqual({
      type: 'QR_CODE',
      valuePattern: `PBR1G${vectors.handle}{totp_value_0}`,
      totpDetails: {
        periodMillis: '300000',
        algorithm: 'TOTP_SHA1',
        parameters: [{ key: vectors.keys.G.toUpperCase(), valueLength: 8 }],
      },
    });
  });
});

describe('classifyRollingRead', () => {
  it.each(vectors.classify)('classifies %j', ({ input, kind, channel, credentialAllowed }) => {
    const r = classifyRollingRead(input);
    expect(r.kind).toBe(kind);
    if (r.kind === 'rolling') {
      expect(r.channel).toBe(channel);
      expect(r.credentialAllowed).toBe(credentialAllowed);
      expect(r.handle).toBe(vectors.handle);
    }
  });
  it('refuses non-strings', () => {
    expect(classifyRollingRead(null)).toEqual({ kind: 'not-rolling' });
    expect(classifyRollingRead(7)).toEqual({ kind: 'not-rolling' });
  });
});

describe('input validation', () => {
  it.each([0, 0.001, 1.5, Number.POSITIVE_INFINITY, Number.NaN, -300, 45])(
    'refuses interval %s',
    async (i) => {
      expect(() => periodFor('G', i)).toThrow(RangeError);
      expect(() => acceptedSteps('G', i, base)).toThrow(RangeError);
      await expect(verifyRollingValue(key('G'), 'G', i, base, '00000000')).rejects.toThrow(
        RangeError,
      );
    },
  );
  it.each([-1, 1.5, Number.POSITIVE_INFINITY, Number.NaN, 2 ** 53])(
    'refuses time %s',
    async (t) => {
      expect(() => acceptedSteps('G', 300, t)).toThrow(RangeError);
      await expect(verifyRollingValue(key('G'), 'G', 300, t, '00000000')).rejects.toThrow(
        RangeError,
      );
    },
  );
  it('refuses a bad step', async () => {
    await expect(totp(ascii, -1)).rejects.toThrow(RangeError);
    await expect(totp(ascii, 1.5)).rejects.toThrow(RangeError);
  });
  it('refuses a field over 65535 bytes', async () => {
    await expect(deriveHandle(master, 'a'.repeat(65536), 's')).rejects.toThrow(RangeError);
  });
  it('length-prefixes fields so the boundary cannot shift', async () => {
    expect(await deriveHandle(master, 'ab', 'c')).not.toBe(await deriveHandle(master, 'a', 'bc'));
    expect(await deriveTotpKey(master, 'ab', 'c', 'G')).not.toEqual(
      await deriveTotpKey(master, 'a', 'bc', 'G'),
    );
  });
});

describe('walletWorksUpToS', () => {
  it('keeps 3 periods of max(interval, 1800 s)', () => {
    expect(walletWorksUpToS('A', 60)).toBe(5400);
    expect(walletWorksUpToS('S', 300)).toBe(5400);
    expect(walletWorksUpToS('A', 1800)).toBe(5400);
    expect(walletWorksUpToS('S', 600, { samsungNative: true })).toBe(1800);
  });
});
