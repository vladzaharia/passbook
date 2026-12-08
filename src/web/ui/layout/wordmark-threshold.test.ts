import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const read = (rel: string) => readFileSync(new URL(rel, import.meta.url), 'utf8');
const px = (rem: number) => rem * 16;
// The full Rule lockup (mark, PassBook, bar, Console) measured 182.7 px at 16 px (Rubik 600).
const FULL_LOCKUP_PX = 183;

const threshold = Number(
  /@container wl-lk \(max-width: ([\d.]+)rem\)/.exec(read('./wordmark.css'))?.[1],
);

describe('lockup compact threshold', () => {
  it('sits above the full lockup width', () => {
    expect(px(threshold)).toBeGreaterThan(FULL_LOCKUP_PX);
  });

  it('keeps the name in the desktop sidebar: 15rem column, 1 px border, px-4', () => {
    const shell = read('./app-shell.tsx');
    const column = Number(/lg:grid-cols-\[([\d.]+)rem_1fr\]/.exec(shell)?.[1]);
    expect(px(column) - 1 - 32).toBeGreaterThanOrEqual(px(threshold));
  });

  it('keeps the name in the nav sheet beside a touch close button', () => {
    const sheetW = Number(/left: \{ sm: 'w-72', md: 'w-(\d+)'/.exec(read('../sheet.tsx'))?.[1]);
    // w-N is N/4 rem; border-r 1 px, px-4, gap-2 (8 px), pointer-coarse close button 44 px.
    expect(px(sheetW / 4) - 1 - 32 - 8 - 44).toBeGreaterThanOrEqual(px(threshold));
  });

  it('puts the phone bar and Developers lockups in a sized container', () => {
    expect(read('./admin-layout.tsx')).not.toMatch(/Wordmark[^>]*\btight\b/);
    expect(read('../../developers/pages/layout.tsx')).toContain('wl-lk-box min-w-0 flex-1');
  });

  it('gives the sheet lockup the room: min-w-0 flex-1', () => {
    expect(read('./admin-layout.tsx')).toContain('className="wl-lk-box min-w-0 flex-1"');
  });

  it('goes bare (mark only) below the name-less lockup width, so the word never meets the search', () => {
    // Mark, bar and surface word without "PassBook" measured 98.1 px at 16 px (the box is 99.8 px at 375 wide, 84.8 px at 360).
    const bare = Number(
      /@container wl-lk \(max-width: ([\d.]+)rem\)\s*\{\s*\.wl-lk:not/.exec(
        read('./wordmark.css'),
      )?.[1],
    );
    expect(px(bare)).toBeGreaterThan(98.2);
    expect(px(bare)).toBeLessThan(px(threshold));
  });
});
