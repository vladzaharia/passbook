import { describe, expect, it } from 'vitest';
import { layoutScene } from './layout.ts';
import { EVERY, inputFor } from './layout-fixtures.ts';
import type { SceneItem } from './scene.ts';

const flat = (items: readonly SceneItem[]): SceneItem[] =>
  items.flatMap((i) => [i, ...('items' in i ? flat(i.items) : [])]);

const bounds = (i: SceneItem) =>
  'x' in i && 'w' in i && 'y' in i && 'h' in i ? { x: i.x, y: i.y, w: i.w, h: i.h } : null;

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

describe('credit in a rect too small for the mark', () => {
  const squeeze = (w: number, h: number) => {
    const design = structuredClone(EVERY);
    for (const f of Object.values(design.formats['card-landscape'] ?? {}) as {
      slots?: { id: string; box: object }[];
    }[])
      for (const slot of f.slots ?? []) if (slot.id === 'credit') slot.box = { r: 4, b: 3, w, h };
    const run = (over: object) => {
      const scene = layoutScene({ ...inputFor(design, 'cr80'), credit: undefined, ...over });
      return { scene, items: scene.pages.flatMap((f) => flat(f.items)) };
    };
    const base = new Set(run({}).items.map((i) => JSON.stringify(i)));
    const withMark = run({ creditMark: true });
    const page = withMark.scene.pages.find((f) => f.face === 'back') ?? withMark.scene.pages[0];
    const added = withMark.items.filter((i) => !base.has(JSON.stringify(i)));
    return { lossy: withMark.scene.lossy, added, page };
  };

  it.each([
    ['narrow', 1.8, 6, true],
    ['short', 24, 1.8, true],
    ['both', 1.2, 1.2, false],
  ])('stays inside a %s rect and marks the scene lossy', (_n, w, h, drawn) => {
    const { lossy, added, page } = squeeze(w, h);
    if (!page) throw new Error('no page');
    const rect = { x: page.wMm - 4 - w, y: page.hMm - 3 - h, w, h };
    expect(lossy).toBe(true);
    expect(added.length > 0).toBe(drawn);
    for (const i of added) {
      const b = bounds(i);
      expect(b).not.toBeNull();
      if (!b) continue;
      expect(b.x).toBeGreaterThanOrEqual(rect.x - 1e-6);
      expect(b.y).toBeGreaterThanOrEqual(rect.y - 1e-6);
      expect(b.x + b.w).toBeLessThanOrEqual(rect.x + rect.w + 1e-6);
      expect(b.y + b.h).toBeLessThanOrEqual(rect.y + rect.h + 1e-6);
    }
  });
});
