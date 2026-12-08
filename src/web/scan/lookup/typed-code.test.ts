import { describe, expect, it } from 'vitest';
import { DEMO_PRINT_CODE as GOOD } from '../../../shared/print-code.ts';
import { caretAt, editRaw, rowedCode, shownCode } from './typed-code.ts';

const groups = (s: string) => s.match(/.{4}/g)?.join(' ') ?? '';

describe('shownCode', () => {
  it('groups a code in progress and leaves other text alone', () => {
    expect(shownCode(GOOD)).toBe(groups(GOOD));
    expect(shownCode('h6k34v5jw')).toBe('H6K3 4V5J W');
    for (const raw of ['Chung Hung', 'CHFHJKMPR', `${GOOD}2`, 'a@b.co'])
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

describe('shownCode, QuadCode', () => {
  it('shows 5 to 8 characters as two groups filling in', () => {
    expect(shownCode('h6k3')).toBe('h6k3');
    expect(shownCode('h6k34')).toBe('H6K3 4');
    expect(shownCode('h6k34v5j')).toBe('H6K3 4V5J');
    expect(shownCode('h6k3-4v5j')).toBe('H6K3 4V5J');
  });
  it('leaves digits alone', () => {
    expect(shownCode('5551234')).toBe('5551234');
  });
});
