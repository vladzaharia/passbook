import { describe, expect, it } from 'vitest';
import {
  contrastRatio,
  PASS_CODE_DIGIT_DEFAULT,
  passCodeDigitColour,
  passCodeGroups,
} from './pass-code-text.ts';

describe('passCodeGroups', () => {
  it('splits into two groups of four, digits apart from letters', () => {
    const [a, b] = passCodeGroups('x7h5-x9jf') ?? [];
    expect(a).toEqual([
      { text: 'X', digit: false },
      { text: '7', digit: true },
      { text: 'H', digit: false },
      { text: '5', digit: true },
    ]);
    expect(b?.map((r) => r.text).join('')).toBe('X9JF');
  });

  it('merges neighbours of one kind into one run', () => {
    const [a] = passCodeGroups('23CF4567') ?? [];
    expect(a).toEqual([
      { text: '23', digit: true },
      { text: 'CF', digit: false },
    ]);
  });

  it('is null for text that is not a pass code', () => {
    expect(passCodeGroups('MEMBER-0001')).toBeNull();
    expect(passCodeGroups('X7H5')).toBeNull();
    expect(passCodeGroups('')).toBeNull();
  });
});

describe('digit colour', () => {
  it('the brand defaults pass 4.5:1 on their own surface', () => {
    expect(contrastRatio(PASS_CODE_DIGIT_DEFAULT.light, '#ffffff') ?? 0).toBeGreaterThanOrEqual(
      4.5,
    );
    expect(contrastRatio(PASS_CODE_DIGIT_DEFAULT.dark, '#0b1220') ?? 0).toBeGreaterThanOrEqual(4.5);
  });

  it('keeps an org colour that reads, falls back to ink when it does not', () => {
    expect(passCodeDigitColour('#006EDC', '#ffffff')).toBe('#006EDC');
    expect(passCodeDigitColour('#FFE066', '#ffffff')).toBeNull();
    expect(passCodeDigitColour('#0b1220', '#0b1220')).toBeNull();
  });

  it('falls back to ink for no colour or one that is not a hex colour', () => {
    expect(passCodeDigitColour(null, '#ffffff')).toBeNull();
    expect(passCodeDigitColour('red', '#ffffff')).toBeNull();
    expect(contrastRatio('#fff', '#000')).toBeCloseTo(21, 0);
  });
});
