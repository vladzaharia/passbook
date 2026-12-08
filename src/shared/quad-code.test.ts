import { describe, expect, it } from 'vitest';
import * as quad from './quad-code.ts';
import {
  DEMO_QUAD_CODE,
  encodeQuad,
  groupQuadCode,
  normaliseQuadCode,
  QUAD_ALPHABET,
  quadKinds,
  quadText,
  spellQuadCode,
} from './quad-code.ts';

const bytes = (...b: number[]) => Uint8Array.from(b);

describe('encodeQuad', () => {
  it('writes fixed vectors, keeping leading zeros', () => {
    expect(encodeQuad(bytes(0, 0, 0, 0, 0, 0, 0, 0))).toBe('22222222');
    expect(encodeQuad(bytes(0, 0, 0, 0, 0, 0, 0, 1))).toBe('22222223');
    expect(encodeQuad(bytes(0, 0, 0, 0, 0, 0, 0, 20))).toBe('22222232');
    expect(encodeQuad(bytes(0, 0, 0, 0, 0, 0, 0, 0), 4)).toBe('2222');
    expect(encodeQuad(bytes(0, 0, 0, 0, 0, 0, 1, 144), 4)).toBe('2322');
  });
  it('reads only the first 8 bytes and wraps modulo 20^chars', () => {
    expect(encodeQuad(bytes(0, 0, 0, 0, 0, 0, 0, 1, 255, 255))).toBe('22222223');
    expect(encodeQuad(bytes(0, 0, 0, 0, 0, 0, 0, 21), 1)).toBe('3');
  });
  it('uses only alphabet characters', () => {
    const q = encodeQuad(bytes(255, 255, 255, 255, 255, 255, 255, 255));
    expect(q).toHaveLength(8);
    for (const c of q) expect(QUAD_ALPHABET).toContain(c);
  });
  it('refuses fewer than 8 bytes', () => {
    expect(() => encodeQuad(new Uint8Array([1, 2, 3, 4]))).toThrow(RangeError);
  });
});

describe('normaliseQuadCode', () => {
  it('drops spacing and upper-cases', () => {
    expect(normaliseQuadCode('h6k3 4v5j')).toBe('H6K34V5J');
    expect(normaliseQuadCode(' H6K3-4V5J ')).toBe('H6K34V5J');
    expect(normaliseQuadCode('H6K3.4V5J')).toBe('H6K34V5J');
    expect(normaliseQuadCode('H6K3·4V5J')).toBe('H6K34V5J');
  });
  it('maps the owner aliases', () => {
    expect(normaliseQuadCode('SBZG NUYC')).toBe('5826MVVC');
    expect(normaliseQuadCode('SSSS SSSS')).toBe('55555555');
    expect(normaliseQuadCode('BBBB ZZZZ')).toBe('88882222');
    expect(normaliseQuadCode('GGGG NNNN')).toBe('6666MMMM');
    expect(normaliseQuadCode('UUUU YYYY')).toBe('VVVVVVVV');
  });
  it('rejects look-alikes outside the alphabet, bad length and other characters', () => {
    for (const bad of ['0000 0000', '1111 1111', 'OOOO OOOO', 'IIII IIII', 'LLLL LLLL']) {
      expect(normaliseQuadCode(bad)).toBeNull();
    }
    expect(normaliseQuadCode('H6K3 4V5')).toBeNull();
    expect(normaliseQuadCode('H6K3 4V5JJ')).toBeNull();
    expect(normaliseQuadCode('H6K3 4V5!')).toBeNull();
    expect(normaliseQuadCode('')).toBeNull();
  });
  it('refuses characters that NFKC expands or that stay outside ASCII', () => {
    expect(normaliseQuadCode('ßK34V5JW')).toBeNull();
    expect(normaliseQuadCode('™K34V5JW')).toBeNull();
    expect(normaliseQuadCode('ﬅK34V5JW')).toBeNull();
    expect(normaliseQuadCode('Н6K34V5J')).toBeNull();
  });

  it('folds fullwidth input and drops a middle dot', () => {
    expect(normaliseQuadCode('Ｈ６Ｋ３·４Ｖ５Ｊ')).toBe('H6K34V5J');
  });
});

describe('display', () => {
  it('groups into two quads in row and stack', () => {
    expect(groupQuadCode('H6K34V5J')).toEqual({ groups: ['H6K3', '4V5J'], layout: 'row' });
    expect(groupQuadCode('h6k3 4v5j', 'stack')).toEqual({
      groups: ['H6K3', '4V5J'],
      layout: 'stack',
    });
  });
  it('throws on bad input instead of returning a run', () => {
    expect(() => groupQuadCode('H6K3')).toThrow();
    expect(() => groupQuadCode('0000 0000')).toThrow();
  });
  it('writes text with one space and spells each character', () => {
    expect(quadText('H6K34V5J')).toBe('H6K3 4V5J');
    expect(spellQuadCode('H6K3 4V5J')).toEqual(['H', '6', 'K', '3', '4', 'V', '5', 'J']);
    expect(quadKinds('H6K3 4V5J')).toEqual([
      'letter',
      'digit',
      'letter',
      'digit',
      'digit',
      'letter',
      'digit',
      'letter',
    ]);
  });
  it('has a demo value that is two groups and normalises', () => {
    expect(DEMO_QUAD_CODE).toBe('H6K3 4V5J');
    expect(normaliseQuadCode(DEMO_QUAD_CODE)).toBe('H6K34V5J');
  });
  it('returns no unspaced 8-character run from any display export', () => {
    const run = /[2-9CFHJKMPRTVWX]{5,}/;
    const out = [
      JSON.stringify(groupQuadCode(DEMO_QUAD_CODE)),
      JSON.stringify(groupQuadCode(DEMO_QUAD_CODE, 'stack')),
      quadText(DEMO_QUAD_CODE),
      JSON.stringify(spellQuadCode(DEMO_QUAD_CODE)),
      DEMO_QUAD_CODE,
    ];
    for (const s of out) expect(s).not.toMatch(run);
  });
  it('exports only the known set, so a new formatter must be added here', () => {
    expect(Object.keys(quad).sort()).toEqual(
      [
        'DEMO_QUAD_CODE',
        'QUAD_ALPHABET',
        'QUAD_GROUP',
        'QUAD_LENGTH',
        'encodeQuad',
        'groupQuadCode',
        'normaliseQuadCode',
        'quadKinds',
        'quadText',
        'spellQuadCode',
      ].sort(),
    );
  });
});
