import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const read = (file: string) => readFileSync(join(process.cwd(), file), 'utf8').replace(/\s+/g, ' ');
const css = read('src/web/scan/ui/scan-tokens.css');

/** The sheet sits on the bar: its bottom is the bar height, one 48 px control row plus padding plus the real inset. */
const barHeight = (pad: number, inset: number) => 48 + 2 * pad + inset;

describe('the bar inset maths', () => {
  it('the bar is the control row, its padding and the inset', () => {
    expect(barHeight(8, 0)).toBe(64);
    expect(barHeight(8, 34)).toBe(98);
  });
  it('tokens name the same formulas', () => {
    expect(css).toContain('--bar-pad: 8px');
    expect(css).toContain('--bar-h: calc(var(--dock-h) + env(safe-area-inset-bottom, 0px))');
  });
  it('the sheet sits above the bar and its action row grows with its buttons', () => {
    const sheet = read('src/web/scan/result/result-sheet.css');
    const actions = read('src/web/scan/ui/scan-actions.css');
    expect(sheet).toContain('max-height: calc(100dvh - var(--scan-card-top) - var(--bar-h))');
    const row = /\.scan-sheet-actions \{[^}]*\}/.exec(actions)?.[0] ?? '';
    expect(row).toContain('height: auto');
    expect(row).not.toMatch(/height: \d/);
  });
  it('no dead .scan-dock rule is left', () => {
    for (const file of ['src/web/scan/help/ask-help.css', 'src/web/scan/result/result-pane.css'])
      expect(read(file)).not.toMatch(/\.scan-dock(?![-\w])/);
  });
  it('the wide actions tray stays in the camera column and the buddy steps out', () => {
    const pane = read('src/web/scan/result/result-pane.css');
    expect(pane).toMatch(
      /\.scan-shell\[data-wide\] \.scan-actions-tray \{[^}]*inset-inline-end: var\(--pane-w\)/,
    );
    expect(pane).toContain(':has(.scan-actions-tray .scan-dock-btn) > .scan-buddy-seat');
  });
});
