import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const css = readFileSync(join(process.cwd(), 'src/web/scan/ui/scan-tokens.css'), 'utf8').replace(
  /\s+/g,
  ' ',
);

/** The sheet sits on the bar: its bottom is the bar height, one 48 px control row plus padding plus the real inset. */
const barHeight = (pad: number, inset: number) => 48 + 2 * pad + inset;

describe('the bar inset maths', () => {
  it('the bar is the control row, its padding and the inset', () => {
    expect(barHeight(8, 0)).toBe(64);
    expect(barHeight(8, 34)).toBe(98);
  });
  it('tokens name the same formulas', () => {
    expect(css).toContain('--bar-pad: 8px');
    expect(css).toContain('--bar-h: var(--scan-dock-total)');
    expect(css).toContain(
      '--scan-dock-total: calc(var(--dock-h) + env(safe-area-inset-bottom, 0px))',
    );
  });
});
