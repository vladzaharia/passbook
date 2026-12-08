import { describe, expect, it } from 'vitest';
import { DEMO_PRINT_CODE as GOOD, normalisePrintCode } from '../../../shared/print-code.ts';
import { typedCode } from './typed-print-code.ts';

const groups = (s: string) => s.match(/.{4}/g)?.join(' ') ?? '';
const typo = `${GOOD.slice(0, 31)}${GOOD.endsWith('2') ? '3' : '2'}`;
const swapped = `${GOOD.slice(0, 4)}${GOOD[5]}${GOOD[4]}${GOOD.slice(6)}`;

describe('typedCode', () => {
  it.each([
    ['flat', GOOD],
    ['grouped', groups(GOOD)],
    ['hyphenated lower case', groups(GOOD).toLowerCase().replaceAll(' ', '-')],
    ['aliased G and N', GOOD.replace('6', 'G').replace('M', 'N')],
    ['aliased B, S, Z, U, Y', GOOD.replace('8', 'B').replace('5', 'S').replace('2', 'Z')],
  ])('accepts %s', (_n, v) => expect(typedCode(v)).toEqual({ code: GOOD }));

  it('reads typed letters exactly as the server parser does', () => {
    const typed = [
      GOOD.toLowerCase(),
      groups(GOOD).toLowerCase().replaceAll(' ', '-'),
      GOOD.replace('6', 'g').replace('M', 'n').replace('8', 'b'),
      typo,
      swapped,
    ];
    for (const v of typed) {
      const server = normalisePrintCode(v);
      expect(typedCode(v)).toEqual('code' in server ? server : 'bad');
    }
  });

  it('accepts aliases for V', () => {
    const v = 'H6K34V5JW3T834MM494VM3W59W3WWK9J';
    expect(typedCode(v.replace('V', 'U'))).toEqual({ code: v });
    expect(typedCode(v.replace('V', 'Y'))).toEqual({ code: v });
  });

  it.each([
    ['a wrong character', typo],
    ['a transposition', swapped],
  ])('marks %s bad', (_n, v) => expect(typedCode(v)).toBe('bad'));

  it.each([
    ['a name', 'Patricia Montgomery Fairbanks'],
    ['a dashed UUID', '0190c7a2-3b4d-7e5f-8a9b-0c1d2e3f4a5b'],
    ['a 32-character hex string', 'd41d8cd98f00b204e9800998ecf8427e'],
    ['an email', 'person@example.com'],
    ['a URL', 'https://example.com/p/abc'],
    ['a name of code letters', 'Chung Hung'],
    ['a member number', 'MC2345678'],
    ['an old P code', 'PK7QM3XRTWA2D5HJN6BV4CEYLZG'],
    ['a short string', GOOD.slice(0, 31)],
    ['a long string', `${GOOD}2`],
  ])('does not take %s for a print code', (_n, v) => expect(typedCode(v)).toBeNull());
});

describe('typedCode, QuadCode', () => {
  it('folds a typed 8-character code and ignores separators', () => {
    expect(typedCode('h6k3 4v5j')).toEqual({ code: 'H6K34V5J' });
    expect(typedCode('B6K3-4V5J')).toEqual({ code: '86K34V5J' });
  });
  it('leaves other 8-character text alone', () => {
    expect(typedCode('Alvarez0')).toBeNull();
    expect(typedCode('H6K34V5')).toBeNull();
  });
});
