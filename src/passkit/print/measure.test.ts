import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import fontkit from '@pdf-lib/fontkit';
import { describe, expect, it } from 'vitest';
import { buildPrintMetrics, METRIC_FILES } from '../../../tools/gen-font-metrics.ts';
import { PRINT_METRICS } from '../../generated/print-metrics.ts';
import { ellipsize, fitText, fontRuns, runWidth, textWidth, wrapText } from './measure.ts';
import type { SceneFace } from './scene.ts';

const root = resolve(import.meta.dirname, '../../..');
type Kit = {
  unitsPerEm: number;
  characterSet: number[];
  glyphForCodePoint(cp: number): { advanceWidth: number };
};
const kit = (face: SceneFace) =>
  fontkit.create(readFileSync(resolve(root, METRIC_FILES[face]))) as unknown as Kit;

/** A seeded generator, so the strings are the same on every run. */
function rng(seed: number) {
  let s = seed;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 2 ** 32;
  };
}

describe('metrics against the fonts', () => {
  for (const face of Object.keys(METRIC_FILES) as SceneFace[]) {
    it(`${face}: width of 200 strings equals the advance sum`, () => {
      const font = kit(face);
      const cps = [...font.characterSet].filter((c) => c > 31);
      const next = rng(face.length * 7919);
      for (let n = 0; n < 200; n++) {
        const len = 1 + Math.floor(next() * 30);
        const chars = Array.from(
          { length: len },
          () => cps[Math.floor(next() * cps.length)] as number,
        );
        const text = String.fromCodePoint(...chars);
        const expected = chars.reduce((a, c) => a + font.glyphForCodePoint(c).advanceWidth, 0);
        const size = 1 + next() * 9;
        expect(runWidth(face, text, size)).toBeCloseTo((expected / font.unitsPerEm) * size, 9);
      }
    });
  }
});

describe('gen determinism', () => {
  it('builds the same file twice and matches the committed one', () => {
    const a = buildPrintMetrics();
    expect(buildPrintMetrics()).toBe(a);
    expect(readFileSync(resolve(root, 'src/generated/print-metrics.ts'), 'utf8')).toBe(a);
    expect(Object.keys(PRINT_METRICS).sort()).toEqual(Object.keys(METRIC_FILES).sort());
  });
});

describe('font runs', () => {
  it('picks the Noto weight behind each face', () => {
    expect(fontRuns('regular', 'ế').runs[0]?.face).toBe('NotoSans-Regular');
    expect(fontRuns('medium', 'ế').runs[0]?.face).toBe('NotoSans-Regular');
    expect(fontRuns('semibold', 'ế').runs[0]?.face).toBe('NotoSans-Bold');
    expect(fontRuns('mono', 'ế').runs[0]?.face).toBe('NotoSans-Bold');
  });

  it('marks text neither font has as lossy and sets it as ?', () => {
    const r = fontRuns('regular', '日本');
    expect(r.lossy).toBe(true);
    expect(r.runs.map((x) => x.text).join('')).toBe('??');
    expect(fontRuns('regular', 'plain').lossy).toBe(false);
    expect(fontRuns('regular', 'ｆｕｌｌ').lossy).toBe(false);
  });
});

describe('wrap, ellipsis, fit', () => {
  const w = (s: string, size = 3) => textWidth(fontRuns('regular', s).runs, size);

  it('wraps on spaces within the width', () => {
    const max = w('hello world') - 0.01;
    const lines = wrapText('regular', 'hello world again', 3, max);
    expect(lines[0]).toBe('hello');
    for (const l of lines) expect(w(l)).toBeLessThanOrEqual(max);
  });

  it('breaks a word wider than the line', () => {
    const lines = wrapText('regular', 'abcdefghijklmnop', 3, w('abcde'));
    expect(lines.join('')).toBe('abcdefghijklmnop');
    expect(lines.length).toBeGreaterThan(2);
  });

  it('truncates with an ellipsis that fits', () => {
    const max = w('hello wo…');
    const out = ellipsize('regular', 'hello world again', 3, max);
    expect(out.endsWith('…')).toBe(true);
    expect(w(out)).toBeLessThanOrEqual(max);
    expect(ellipsize('regular', 'hi', 3, max)).toBe('hi');
  });

  it('shrinks to fit, then truncates at the minimum', () => {
    const max = w('hello world', 4);
    const fit = fitText({
      key: 'regular',
      text: 'hello world',
      size: [6, 2],
      maxWidth: max,
      lines: 1,
    });
    expect(fit.size).toBeLessThanOrEqual(4);
    expect(fit.size).toBeGreaterThan(3.5);
    expect(fit.truncated).toBe(false);
    const small = fitText({
      key: 'regular',
      text: 'hello world and more words',
      size: [6, 5],
      maxWidth: max,
      lines: 1,
    });
    expect(small.size).toBe(5);
    expect(small.truncated).toBe(true);
    expect(small.lines[0]?.text.endsWith('…')).toBe(true);
    expect(small.lines[0]?.width).toBeLessThanOrEqual(max + 1e-9);
  });

  it('truncates a word broken by character without adding a space', () => {
    const max = w('abcde', 3) + 0.01;
    const out = fitText({
      key: 'regular',
      text: 'abcdefghijklmnop',
      size: [3, 3],
      maxWidth: max,
      lines: 1,
    });
    expect(out.truncated).toBe(true);
    expect(out.lines[0]?.text).not.toContain(' ');
    expect(out.lines[0]?.text.endsWith('…')).toBe(true);
    const two = fitText({
      key: 'regular',
      text: 'abcdefghijklmnop',
      size: [3, 3],
      maxWidth: max,
      lines: 2,
    });
    expect(two.lines.map((l) => l.text).join('')).not.toContain(' ');
  });

  it('adds letter spacing per character', () => {
    expect(textWidth(fontRuns('regular', 'abc').runs, 3, 0.5)).toBeCloseTo(w('abc') + 1.5, 9);
  });
});
