import { describe, expect, it } from 'vitest';
import {
  DEMO_PRINT_CODE,
  encodePrintCode,
  isValidPrintCode,
  normalisePrintCode,
  PRINT_CODE_ALPHABET,
  PRINT_CODE_LENGTH,
  printCodeCheck,
} from './print-code.ts';

/** Small seeded generator: no wall clock, same codes every run. */
function rng(seed: number) {
  let s = seed >>> 0;
  return () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return s;
  };
}

const randomCode = (next: () => number): string => {
  const bytes = new Uint8Array(32);
  for (let i = 0; i < 32; i++) bytes[i] = next() >>> 24;
  return encodePrintCode(bytes);
};

const put = (code: string, i: number, ch: string) => code.slice(0, i) + ch + code.slice(i + 1);

describe('print code', () => {
  it('has a 20-character alphabet without look-alikes or vowels', () => {
    expect(PRINT_CODE_ALPHABET).toHaveLength(20);
    expect(new Set(PRINT_CODE_ALPHABET).size).toBe(20);
    for (const ch of '0OQD1ILZSBGUYNAE') expect(PRINT_CODE_ALPHABET).not.toContain(ch);
  });

  it('encodes 32 bytes to a valid 32-character code, big-endian', () => {
    const zero = encodePrintCode(new Uint8Array(32));
    expect(zero.slice(0, 30)).toBe('2'.repeat(30));
    expect(zero).toHaveLength(PRINT_CODE_LENGTH);
    expect(isValidPrintCode(zero)).toBe(true);
    const one = new Uint8Array(32);
    one[31] = 1;
    expect(encodePrintCode(one).slice(0, 30)).toBe(`${'2'.repeat(29)}3`);
  });

  it('accepts the demo code in every written form', () => {
    expect(isValidPrintCode(DEMO_PRINT_CODE)).toBe(true);
    const grouped = DEMO_PRINT_CODE.match(/.{4}/g)?.join(' ') ?? '';
    for (const raw of [
      grouped,
      grouped.toLowerCase(),
      grouped.replaceAll(' ', '-'),
      ` ${grouped} `,
    ])
      expect(normalisePrintCode(raw)).toEqual({ code: DEMO_PRINT_CODE });
  });

  it('maps look-alikes, then checks', () => {
    for (const [digit, alias] of [
      ['2', 'z'],
      ['8', 'B'],
      ['5', 's'],
      ['6', 'G'],
      ['6', 'g'],
      ['M', 'N'],
      ['M', 'n'],
      ['V', 'U'],
      ['V', 'u'],
      ['V', 'Y'],
      ['V', 'y'],
    ] as const) {
      const payload = digit.repeat(30);
      const code = payload + printCodeCheck(payload);
      expect(normalisePrintCode(code.replaceAll(digit, alias))).toEqual({ code });
    }
  });

  it('rejects bad characters, lengths and checks with a stable class', () => {
    for (const ch of '0OQD1ILAE!') {
      expect(normalisePrintCode(put(DEMO_PRINT_CODE, 3, ch))).toEqual({ error: 'char' });
    }
    expect(normalisePrintCode(DEMO_PRINT_CODE.slice(1))).toEqual({ error: 'length' });
    expect(normalisePrintCode(`${DEMO_PRINT_CODE}2`)).toEqual({ error: 'length' });
    expect(normalisePrintCode('')).toEqual({ error: 'length' });
    expect(normalisePrintCode(put(DEMO_PRINT_CODE, 5, '2'))).toEqual({ error: 'check' });
  });

  it('catches every single substitution and every transposition in random codes', () => {
    const next = rng(20261130);
    for (let n = 0; n < 40; n++) {
      const code = randomCode(next);
      expect(isValidPrintCode(code)).toBe(true);
      for (let i = 0; i < PRINT_CODE_LENGTH; i++) {
        for (const ch of PRINT_CODE_ALPHABET) {
          if (ch !== code[i]) expect(isValidPrintCode(put(code, i, ch))).toBe(false);
        }
        for (let j = i + 1; j < 30 && i < 30; j++) {
          if (code[i] === code[j]) continue;
          const t = put(put(code, i, code.charAt(j)), j, code.charAt(i));
          expect(isValidPrintCode(t)).toBe(false);
        }
      }
    }
  });
});
