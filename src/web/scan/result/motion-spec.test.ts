import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { SCAN_TIMING } from '../timing.ts';

const read = (f: string) => readFileSync(join(process.cwd(), 'src/web/scan/result', f), 'utf8');
const bare = (f: string) => read(f).replace(/\/\*[\s\S]*?\*\//g, '');
const css = bare('./motion.css');
const frame = bare('./result-frame.css');
const sheet = bare('./result-sheet.css');

describe('verdict motion never delays the verdict', () => {
  it('the sheet settles in at most 120 ms and no part of it waits', () => {
    expect(SCAN_TIMING.CARD_RISE).toBeLessThanOrEqual(120);
    expect(SCAN_TIMING.BEAT_DELAY).toBe(0);
    expect(css).not.toMatch(/scan-verdict-text|scan-glyph-row|scan-verdict-head/);
    // The sheet's times are written from SCAN_TIMING by the shell; the CSS holds no number of its own.
    expect(css).toMatch(/animation: scan-sheet-in var\(--sheet-in\)/);
    expect(css).not.toMatch(/animation:[^;]*\d+ms/);
  });

  it('only transform and opacity animate on the sheet and the frame', () => {
    for (const source of [css, sheet, frame]) {
      expect(source).not.toMatch(
        /(?:transition|animation)[^;]*\b(?:top|left|height|width|margin)\b/,
      );
      expect(source).not.toMatch(/backdrop-filter/);
    }
  });

  it('a delay is never part of a verdict animation', () => {
    expect(css).not.toMatch(/animation-delay/);
    expect(frame).not.toMatch(/transition-delay|animation-delay/);
  });
});
