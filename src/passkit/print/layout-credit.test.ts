import { describe, expect, it } from 'vitest';
import { layoutScene } from './layout.ts';
import { EVERY, inputFor } from './layout-fixtures.ts';
import type { SceneItem } from './scene.ts';

const flat = (items: readonly SceneItem[]): SceneItem[] =>
  items.flatMap((i) => [i, ...('items' in i ? flat(i.items) : [])]);

const credit = (over: Record<string, unknown>) => {
  const scene = layoutScene({ ...inputFor(EVERY, 'cr80'), ...over });
  const items = scene.pages.flatMap((f) => flat(f.items));
  return {
    lossy: scene.lossy,
    texts: items.flatMap((i) => (i.type === 'text' ? [i.runs.map((r) => r.text).join('')] : [])),
    paths: items.filter((i) => i.type === 'path').length,
  };
};

describe('credit', () => {
  it('draws "Powered by", the mark and the name', () => {
    const c = credit({ credit: 'Powered by', creditMark: true, creditName: 'PassBook' });
    // The fixture's 24 mm box has room for the name and the mark, not the whole line.
    expect(c.texts).toContain('PassBook');
    expect(c.paths).toBeGreaterThanOrEqual(3);
  });

  it('draws the mark alone', () => {
    const without = credit({ credit: undefined });
    const c = credit({ credit: undefined, creditMark: true });
    expect(c.paths - without.paths).toBeGreaterThanOrEqual(3);
    expect(c.texts).not.toContain('PassBook');
  });

  it('keeps a plain line where no mark is asked for', () => {
    const c = credit({ credit: 'Made with PassBook' });
    expect(c.texts).toContain('Made with PassBook');
  });

  it('marks the scene lossy when the credit is drawn with less than asked for', () => {
    const asked = { credit: 'Powered by', creditMark: true, creditName: 'PassBook' };
    expect(credit({ credit: undefined, creditMark: true }).lossy).toBe(false);
    expect(credit(asked).lossy).toBe(true);
  });
});
