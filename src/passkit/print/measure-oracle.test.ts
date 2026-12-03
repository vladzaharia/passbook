import { describe, expect, it } from 'vitest';
import { ellipsize, type FontKey, fitText, fontRuns, textWidth, wrapText } from './measure.ts';
import * as old from './measure-oracle.ts';

function rng(seed: number) {
  let s = seed;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 2 ** 32;
  };
}

const KEYS: FontKey[] = ['regular', 'medium', 'semibold', 'bold', 'mono'];
const WORDS = [
  'alpha',
  'beta',
  'gamma',
  'Delta',
  'e',
  'Zürich',
  'naïve',
  'щука',
  '東京',
  'ﬁne',
  'x²',
  '12:30',
  'a/b',
  '—',
  '…',
];
const GAPS = [' ', ' ', ' ', '  ', ' \t', '\n'];

/** A seeded string: mostly ASCII words, some accents, Cyrillic, CJK, ligatures, runs of spaces. */
function sample(seed: number): string {
  const next = rng(seed);
  const n = 1 + Math.floor(next() * 14);
  let out = next() < 0.1 ? ' ' : '';
  for (let i = 0; i < n; i++) {
    const ascii = next() < 0.7;
    const word = ascii
      ? 'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789.,-'
          .split('')
          .filter(() => next() < 0.3)
          .join('')
      : (WORDS[Math.floor(next() * WORDS.length)] as string);
    out +=
      word +
      (i < n - 1 ? (GAPS[Math.floor(next() * GAPS.length)] as string) : next() < 0.1 ? ' ' : '');
  }
  return out;
}

const SEEDS = Array.from({ length: 400 }, (_, i) => i + 1);
const at = (seed: number) => {
  const next = rng(seed * 31);
  return {
    key: KEYS[seed % KEYS.length] as FontKey,
    size: 1 + next() * 4,
    width: next() * 60,
    spacing: seed % 3 === 0 ? 0 : next() * 0.3,
  };
};

describe('measure against the routines before memoisation', () => {
  it('fontRuns gives the same runs and lossy flag, again on a repeat', () => {
    for (const seed of SEEDS) {
      const text = sample(seed);
      const key = at(seed).key;
      const want = old.fontRuns(key, text);
      expect(fontRuns(key, text), `seed ${seed}`).toEqual(want);
      expect(fontRuns(key, text), `seed ${seed} repeat`).toEqual(want);
    }
  });

  it('a caller that edits the runs it got does not change the next result', () => {
    const a = fontRuns('regular', 'Zürich ﬁne');
    for (const r of a.runs) r.text = 'x';
    expect(fontRuns('regular', 'Zürich ﬁne')).toEqual(old.fontRuns('regular', 'Zürich ﬁne'));
  });

  it('wrapText wraps like the old wrap, bit for bit', () => {
    for (const seed of SEEDS) {
      const { key, size, width, spacing } = at(seed);
      const text = sample(seed);
      expect(wrapText(key, text, size, width, spacing), `seed ${seed}`).toEqual(
        old.wrapText(key, text, size, width, spacing),
      );
    }
  });

  it('ellipsize cuts where the one-character walk cut', () => {
    for (const seed of SEEDS) {
      const { key, size, width, spacing } = at(seed);
      const text = sample(seed);
      expect(ellipsize(key, text, size, width / 3, spacing), `seed ${seed}`).toBe(
        old.ellipsize(key, text, size, width / 3, spacing),
      );
    }
  });

  it('ellipsize of long plain text matches at every width', () => {
    const text = 'The quick brown fox jumps over the lazy dog, again and again and again.';
    for (const key of KEYS)
      for (let w = 0; w < 80; w += 0.7)
        expect(ellipsize(key, text, 3, w, 0.05)).toBe(old.ellipsize(key, text, 3, w, 0.05));
  });

  it('fitText fits like the old walk', () => {
    for (const seed of SEEDS) {
      const { key, size, width, spacing } = at(seed);
      const input = {
        key,
        text: sample(seed),
        size: [size + 3, size] as [number, number],
        maxWidth: width,
        lines: 1 + (seed % 3),
        spacing,
      };
      const got = fitText(input);
      const want = old.fitText(input);
      expect(got, `seed ${seed}`).toEqual(want);
      for (const l of got.lines) expect(l.width).toBe(textWidth(l.runs, got.size, spacing));
    }
  });
});
