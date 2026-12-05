import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const css = readFileSync(join(process.cwd(), 'src/web/scan/ui/scan-tokens.css'), 'utf8').replace(
  /\s+/g,
  ' ',
);

/** The sheet sits on the bar: its bottom is the bar height, which holds the real inset. Fixed values, no layout engine. */
const barHeight = (dockH: number, inset: number, phone: boolean) =>
  phone ? dockH - 44 + Math.max(44, inset + 8) : dockH - 42 + Math.max(42, inset + 8);

describe('the bar inset maths', () => {
  it('a phone with a home indicator, and without, reserves the dock height', () => {
    expect(barHeight(168, 34, true)).toBe(168);
    expect(barHeight(168, 0, true)).toBe(168);
    expect(barHeight(168, 48, true)).toBe(180);
  });
  it('a tablet reserves its dock plus the inset beyond 34', () => {
    expect(barHeight(174, 0, false)).toBe(174);
    expect(barHeight(174, 40, false)).toBe(180);
  });
  it('tokens name the same formulas', () => {
    expect(css).toContain('--bar-pad: 8px');
    expect(css).toContain('--bar-h: var(--scan-dock-total)');
    expect(css).toContain(
      'var(--scan-dock-h) - 44px + max(44px, env(safe-area-inset-bottom, 0px) + 8px)',
    );
    expect(css).toContain(
      'var(--scan-dock-h) - 42px + max(42px, env(safe-area-inset-bottom, 0px) + 8px)',
    );
  });
});
