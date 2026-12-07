import { describe, expect, it } from 'vitest';
import { hexOf, kioskMediaOf } from './screen-ways.ts';

describe('kioskMediaOf', () => {
  it('leads with the phone wallet, then tag when entitled, then print; never code', () => {
    expect(kioskMediaOf({ hasPasses: true, nfcTags: true })).toEqual(['wallet', 'tag', 'print']);
    expect(kioskMediaOf({ hasPasses: true, nfcTags: false })).toEqual(['wallet', 'print']);
  });
  it('is empty with no pass', () => {
    expect(kioskMediaOf({ hasPasses: false, nfcTags: true })).toEqual([]);
  });
});

describe('hexOf', () => {
  it('normalises pass colours', () => {
    expect(hexOf('rgb(255, 0, 16)', '#000000')).toBe('#ff0010');
    expect(hexOf('#ABC', '#000000')).toBe('#aabbcc');
    expect(hexOf('#AABBCC', '#000000')).toBe('#aabbcc');
    expect(hexOf('rgb(300,0,0)', '#123456')).toBe('#123456');
    expect(hexOf(undefined, '#123456')).toBe('#123456');
    expect(hexOf('red', '#123456')).toBe('#123456');
  });
});
