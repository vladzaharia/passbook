import { describe, expect, it } from 'vitest';
import { QUAD_DIGIT_FALLBACK, quadDigitColor } from './quad-digit.ts';

const INK = 'var(--pk-text-strong)';

describe('quadDigitColor', () => {
  it('keeps a brand colour that reads at 4.5:1', () => {
    expect(quadDigitColor('#0b5f6e', '#ffffff', INK)).toBe('#0b5f6e');
  });
  it('falls back to ink below 4.5:1', () => {
    expect(quadDigitColor('#7fd6e4', '#ffffff', INK)).toBe(INK);
    expect(quadDigitColor('#0b3f4a', '#060912', INK)).toBe(INK);
  });
  it('judges the surface it sits on', () => {
    expect(quadDigitColor('#85c4ff', '#060912', INK)).toBe('#85c4ff');
    expect(quadDigitColor('#85c4ff', '#ffffff', INK)).toBe(INK);
  });
  it('returns null without a usable colour so the fallback stays', () => {
    expect(quadDigitColor(null, '#ffffff', INK)).toBeNull();
    expect(quadDigitColor('teal', '#ffffff', INK)).toBeNull();
    expect(QUAD_DIGIT_FALLBACK).toBe('light-dark(#0076C3, #85C4FF)');
  });
});
