import { describe, expect, it } from 'vitest';
import { PRINT_CODE_ALPHABET, SETUP_CODE_LENGTH } from '../../../shared/print-code.ts';
import { generateSetupCode } from './badge-setup.ts';

const SIZE = PRINT_CODE_ALPHABET.length;
/** The largest multiple of the alphabet size a byte can reach: bytes at or above it must be redrawn. */
const ACCEPT_BELOW = 256 - (256 % SIZE);

/** A seeded xorshift32 byte stream that counts what it hands out. Deterministic, so no run differs. */
function countingSource(seed: number) {
  let s = seed >>> 0 || 1;
  const tally = { bytes: 0, rejected: 0, calls: 0 };
  const source = (n: number) => {
    tally.calls += 1;
    return Uint8Array.from({ length: n }, () => {
      s ^= s << 13;
      s >>>= 0;
      s ^= s >>> 17;
      s ^= s << 5;
      s >>>= 0;
      const byte = (s >>> 8) & 0xff;
      tally.bytes += 1;
      if (byte >= ACCEPT_BELOW) tally.rejected += 1;
      return byte;
    });
  };
  return { source, tally };
}

describe('BO4 setup code alphabet has no modulo bias', () => {
  it('maps the 240 accepted byte values onto the symbols equally', () => {
    const perSymbol = new Map<string, number>();
    for (let v = 0; v < ACCEPT_BELOW; v += 1) {
      const code = generateSetupCode((n) => new Uint8Array(n).fill(v));
      expect(code).toBe(PRINT_CODE_ALPHABET.charAt(v % SIZE).repeat(SETUP_CODE_LENGTH));
      const symbol = code.charAt(0);
      perSymbol.set(symbol, (perSymbol.get(symbol) ?? 0) + 1);
    }
    expect(perSymbol.size).toBe(SIZE);
    for (const n of perSymbol.values()) expect(n).toBe(ACCEPT_BELOW / SIZE);
  });

  it.each(Array.from({ length: 256 - ACCEPT_BELOW }, (_, i) => ACCEPT_BELOW + i))(
    'never turns the rejected byte %i into a symbol',
    (rejected) => {
      let calls = 0;
      const code = generateSetupCode((n) => {
        calls += 1;
        return new Uint8Array(n).fill(calls === 1 ? rejected : 0);
      });
      expect(calls).toBe(2);
      expect(code).toBe(PRINT_CODE_ALPHABET.charAt(0).repeat(SETUP_CODE_LENGTH));
    },
  );

  it('keeps every symbol within 3% of its share over 100000 codes, exercising the rejection path', () => {
    const { source, tally } = countingSource(0x9e3779b9);
    const counts = new Map<string, number>();
    const codes = 100_000;
    for (let i = 0; i < codes; i += 1)
      for (const ch of generateSetupCode(source)) counts.set(ch, (counts.get(ch) ?? 0) + 1);
    const expected = (codes * SETUP_CODE_LENGTH) / SIZE;
    expect(counts.size).toBe(SIZE);
    for (const n of counts.values()) expect(Math.abs(n - expected)).toBeLessThan(expected * 0.03);
    expect(tally.rejected).toBeGreaterThan(0);
    expect(tally.rejected / tally.bytes).toBeGreaterThan(0.05);
    expect(tally.rejected / tally.bytes).toBeLessThan(0.08);
  });

  it('draws bytes only from the source it is given, never from another generator', () => {
    const { source, tally } = countingSource(7);
    generateSetupCode(source);
    expect(tally.calls).toBeGreaterThanOrEqual(1);
    expect(tally.bytes).toBe(tally.calls * SETUP_CODE_LENGTH * 2);
  });
});
