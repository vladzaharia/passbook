import { describe, expect, it } from 'vitest';
import { greyContrast } from '../template/paper-ink.ts';
import { CARD_BLACK, cardFill, derivePalette, INK, PAPER, textColour } from './palette.ts';

const pass = (bg: string, fg: string, label = fg) => ({ pass: { bg, fg, label } });

describe('derivePalette', () => {
  it('takes the pass colours by default', () => {
    expect(derivePalette({}, pass('#1A2B3C', '#ffffff', '#ffcc00'))).toEqual({
      bg: '#1a2b3c',
      fg: '#ffffff',
      accent: expect.any(String),
      ink: INK,
      paper: PAPER,
    });
  });

  it('keeps a pale background and gives it a dark fg instead of switching to mono', () => {
    const p = derivePalette({}, pass('#fde8f0', '#ffffff', '#ffd0e0'));
    expect(p.bg).toBe('#fde8f0');
    expect(p.fg).toBe(INK);
    expect(greyContrast(p.accent, p.paper)).toBeGreaterThanOrEqual(4.5);
  });

  it('gives a mid-tone pair whichever of black or white reads', () => {
    const p = derivePalette({}, pass('#1f3a93', '#4a5fa8'));
    expect(p.fg).toBe(PAPER);
  });

  it('follows design refs and lets the org custom values win', () => {
    const src = {
      ...pass('#111111', '#eeeeee', '#888888'),
      brand: { bg: '#003366', fg: '#ffffff', label: '#99ccff' },
    };
    const design = { palette: { bg: 'brand.bg', accent: '#aa0000' } };
    expect(derivePalette(design, src).bg).toBe('#003366');
    expect(derivePalette(design, src).accent).toBe('#aa0000');
    expect(derivePalette(design, { ...src, custom: { bg: '#224466' } }).bg).toBe('#224466');
  });

  it('keeps ink pure black whatever the design asks', () => {
    expect(derivePalette({ palette: { ink: '#222222' } }, pass('#000', '#fff')).ink).toBe(INK);
  });

  it('is black on white in mono', () => {
    expect(derivePalette({}, pass('#ff0000', '#ffffff'), 'mono')).toEqual({
      bg: PAPER,
      fg: INK,
      accent: INK,
      ink: INK,
      paper: PAPER,
    });
  });
});

describe('K rules', () => {
  it('clamps black fills to #141414 on card only', () => {
    expect(cardFill('#000000', true)).toBe(CARD_BLACK);
    expect(cardFill('#0a0a0a', true)).toBe(CARD_BLACK);
    expect(cardFill('#333333', true)).toBe('#333333');
    expect(cardFill('#000000', false)).toBe('#000000');
  });

  it('raises each channel to 0x14 and keeps the hue of a dark colour', () => {
    expect(cardFill('#000033', true)).toBe('#141433');
    expect(cardFill('#2a0040', true)).toBe('#2a1440');
    expect(cardFill('#000000', true)).toBe('#141414');
    expect(cardFill('#1d3557', true)).toBe('#1d3557');
  });

  it('sets text under 7 pt in ink', () => {
    const p = derivePalette({}, pass('#1a2b3c', '#ffffff'));
    expect(textColour(p, 'fg', 6)).toBe(INK);
    expect(textColour(p, 'fg', 7)).toBe('#ffffff');
  });
});
