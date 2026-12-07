import { describe, expect, it } from 'vitest';
import { hasScanCodeShape } from './code-shape.ts';
import { leaksSecret } from './privacy.ts';

const CODE = 'K7M4Q2WXABCDEFGHJKLMNPQRST'.slice(0, 26);
const OTHER = 'ZZ22334455667722AABBCCDDEE';
const grouped = (code: string, sep: string) => [...code.match(/.{1,4}/g)!].join(sep);

describe('hasScanCodeShape', () => {
  it('matches the code plain, lower-cased and in the printed grouping', () => {
    expect(CODE).toHaveLength(26);
    for (const text of [
      CODE,
      CODE.toLowerCase(),
      grouped(CODE, '-'),
      grouped(CODE, ' '),
      grouped(CODE, ' ').toLowerCase(),
      OTHER,
    ])
      expect(hasScanCodeShape(text)).toBe(true);
  });

  it('matches a code embedded with non-alphanumeric boundaries', () => {
    expect(hasScanCodeShape(`was ${CODE}.`)).toBe(true);
    expect(hasScanCodeShape(`code:${CODE};x`)).toBe(true);
    expect(hasScanCodeShape(`[${grouped(CODE, '-')}]`)).toBe(true);
  });

  it('matches a code glued to a prefix or suffix digit, and the extra separators', () => {
    expect(hasScanCodeShape(`]Q1${CODE}`)).toBe(true);
    expect(hasScanCodeShape(`${CODE}0`)).toBe(true);
    for (const sep of ['\u00a0', '\u2013', '_', '.'])
      expect(hasScanCodeShape(grouped(CODE, sep)), sep).toBe(true);
    expect(hasScanCodeShape(grouped(CODE, '%20'))).toBe(true);
  });

  it('keeps words, slugs and prose visible', () => {
    for (const text of [
      'springfieldcommunitycenter',
      'membershipExpirationNotice',
      'https://example.org/springfieldcommunitycenter',
      'come back next week with this ID',
      'ABCD EFGH JKLM NPQR STUV WX',
      'abcd-efgh-jklm-npqr-stuv-wx',
    ])
      expect(hasScanCodeShape(text), text).toBe(false);
  });

  it('leaves near-misses and ordinary text visible', () => {
    for (const text of [
      CODE.slice(0, 25),
      `${CODE}A`,
      `X${CODE}`,
      'SPRING SEASON PASS GOLD TIER',
      'ANNUAL MEMBERSHIP GOLD TIER',
      'the quick brown fox jumps over the lazy dog',
      `${CODE.slice(0, 12)}0${CODE.slice(13)}`,
      `${CODE.slice(0, 12)}1${CODE.slice(13)}`,
      `${CODE.slice(0, 12)}8${CODE.slice(13)}`,
      `${CODE.slice(0, 12)}9${CODE.slice(13)}`,
      '0190c6b2-7f3a-7c11-9a4e-5b2d8e1f3a60',
      'K7M4Q2WX',
      grouped(CODE, '-').replace('-', ' '),
    ])
      expect(hasScanCodeShape(text), text).toBe(false);
  });

  it('is applied by leaksSecret, which says when only the shape matched', () => {
    let shapeOnly = 0;
    expect(leaksSecret(CODE, [], () => shapeOnly++)).toBe(true);
    expect(shapeOnly).toBe(1);
    expect(leaksSecret('abcdef', ['abcdef'], () => shapeOnly++)).toBe(true);
    expect(shapeOnly).toBe(1);
    expect(leaksSecret('plain text here', [])).toBe(false);
  });
});
