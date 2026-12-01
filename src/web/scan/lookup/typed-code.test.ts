import { describe, expect, it } from 'vitest';
import { DEMO_PRINT_CODE as GOOD } from '../../../shared/print-code.ts';
import { caretAt, editRaw, rowedCode, shownCode, typedCode } from './typed-code.ts';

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

describe('shownCode', () => {
  it('groups a code in progress and leaves other text alone', () => {
    expect(shownCode(GOOD)).toBe(groups(GOOD));
    expect(shownCode('h6k34v5jw')).toBe('H6K3 4V5J W');
    for (const raw of ['Chung Hung', 'CHFHJKMPR', 'h6k34v5j', `${GOOD}2`, 'a@b.co'])
      expect(shownCode(raw)).toBe(raw);
  });

  it('maps a caret by characters that are not gaps', () => {
    expect(caretAt('H6K3 4V5J W', 4)).toBe(4);
    expect(caretAt('H6K3 4V5J W', 5)).toBe(6);
    expect(caretAt('H6K3 4V5J W', 99)).toBe(11);
  });

  it('breaks a code into two rows of four groups', () => {
    expect(rowedCode(shownCode(GOOD))).toBe(
      `${groups(GOOD.slice(0, 16))}\n${groups(GOOD.slice(16))}`,
    );
    expect(rowedCode('H6K3 4V5J W')).toBe('H6K3 4V5J W');
    expect(rowedCode('Chung Hung Hung Hung Hung')).toBe('Chung Hung Hung Hung Hung');
  });

  it('counts the row break as a gap for the caret', () => {
    const rowed = rowedCode(shownCode(GOOD));
    expect(caretAt(rowed, 16)).toBe(16 + 3);
    expect(caretAt(rowed, 17)).toBe(16 + 3 + 1 + 1);
    expect(rowed.replace(/\s/g, '')).toBe(GOOD);
  });

  it('shows text with separators as typed, but a pasted full code grouped', () => {
    expect(shownCode('mc-2345-678x')).toBe('mc-2345-678x');
    expect(shownCode('h6k3 4v5j w3t8')).toBe('h6k3 4v5j w3t8');
    const pasted = `${groups(GOOD.slice(0, 16))}\n${groups(GOOD.slice(16))}`;
    expect(shownCode(pasted)).toBe(groups(GOOD));
    expect(shownCode(groups(GOOD).replaceAll(' ', '-'))).toBe(groups(GOOD));
  });
});

describe('editRaw', () => {
  const raw = 'c2fhjkmprtvw';
  const shown = shownCode(raw);

  it('keeps the case of what was typed when characters are added', () => {
    expect(shown).toBe('C2FH JKMP RTVW');
    expect(editRaw(raw, shown, 'C2FH JKMP RTVWx', 15, 'insertText')).toEqual({
      raw: 'c2fhjkmprtvwx',
      count: 13,
    });
    expect(editRaw(raw, shown, 'C2FHk JKMP RTVW', 5, 'insertText')).toEqual({
      raw: 'c2fhkjkmprtvw',
      count: 5,
    });
  });

  it('deletes the character before a gap on Backspace at the gap', () => {
    expect(editRaw(raw, shown, 'C2FHJKMP RTVW', 4, 'deleteContentBackward')).toEqual({
      raw: 'c2fjkmprtvw',
      count: 3,
    });
  });

  it('removes a selected range', () => {
    expect(editRaw(raw, shown, 'C2FH RTVW', 5, 'deleteContentBackward')).toEqual({
      raw: 'c2fhrtvw',
      count: 4,
    });
  });

  it('keeps separators of a pasted code that is shown grouped', () => {
    const pasted = `${groups(GOOD.slice(0, 16)).toLowerCase()}-${groups(GOOD.slice(16)).toLowerCase()}`;
    const out = editRaw(pasted, shownCode(pasted), `X${groups(GOOD)}`, 1, 'insertText');
    expect(out.raw.startsWith('Xh6k3 4v5j')).toBe(true);
    expect(out.raw).toContain('-');
  });
});
