import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { SCAN_TIMING } from '../timing.ts';

const css = readFileSync(new URL('./motion.css', import.meta.url), 'utf8');

describe('verdict motion never delays the verdict', () => {
  it('the card settles in at most 120 ms and no part of it waits', () => {
    expect(SCAN_TIMING.CARD_RISE).toBeLessThanOrEqual(120);
    expect(SCAN_TIMING.BEAT_DELAY).toBe(0);
    expect(css).not.toMatch(/scan-verdict-text|scan-glyph-row|scan-result-band/);
    for (const [, ms] of css.matchAll(/animation: scan-result-rise (\d+)ms/g))
      expect(Number(ms)).toBeLessThanOrEqual(120);
  });
});
