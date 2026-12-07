import { describe, expect, it } from 'vitest';
import { DIGIT_DEFAULT, digitColourOn } from './pass-code-digits.ts';

describe('digitColourOn', () => {
  it('uses the generated default when unset, the org colour at 4.5:1, else ink', () => {
    expect(DIGIT_DEFAULT).toEqual({ light: '#0076C3', dark: '#85C4FF' });
    expect(digitColourOn('light', '')).toEqual({ colour: DIGIT_DEFAULT.light, faint: false });
    expect(digitColourOn('dark', '')).toEqual({ colour: DIGIT_DEFAULT.dark, faint: false });
    expect(digitColourOn('light', '#003366').faint).toBe(false);
    expect(digitColourOn('light', '#ffff00').faint).toBe(true);
    expect(digitColourOn('dark', '#003366').faint).toBe(true);
  });
});
