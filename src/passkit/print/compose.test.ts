/** The home sheet composer places faces exactly where `sheetLayout` says (02 1.3, 1.10). */
import { describe, expect, it } from 'vitest';
import { sheetLayout } from '../template/paper-geometry.ts';
import { PAPER_SHEETS, PAPER_SIZES, PAPER_SPECS, sheetApplies } from '../template/paper-sizes.ts';
import { composeSheet } from './compose.ts';
import { CAP_URL, CODE, LOOKUP, SCAN, SERIAL } from './layout-fixtures.ts';
import type { SceneItem, ScenePage } from './scene.ts';

const credentials = {
  scanCode: SCAN,
  serial: SERIAL,
  lookup: LOOKUP,
  printCode: CODE,
  capabilityUrls: [CAP_URL],
};

const face = (w: number, h: number): ScenePage => ({
  wMm: w,
  hMm: h,
  face: 'front',
  items: [{ type: 'rect', x: 0, y: 0, w, h, fill: '#1d3557' }],
});

const compose = (
  size: (typeof PAPER_SIZES)[number],
  sheet: (typeof PAPER_SHEETS)[number],
  more = {},
) =>
  composeSheet({
    size,
    sheet,
    faces: [face(10, 10), face(10, 10)],
    carrier: {
      brand: 'Harbour Lights',
      contact: ['(408) 555-0134'],
      meta: 'Print 2 · Issued 19 Nov 2026',
    },
    credentials,
    ...more,
  });

const text = (items: SceneItem[]): string[] =>
  items.flatMap((i) =>
    i.type === 'text'
      ? [i.runs.map((r) => r.text).join('')]
      : i.type === 'group' || i.type === 'clip'
        ? text(i.items)
        : [],
  );

describe.each(PAPER_SIZES.filter(sheetApplies))('%s', (size) => {
  it.each(PAPER_SHEETS)('on %s equals sheetLayout', (sheet) => {
    const layout = sheetLayout(size, sheet);
    const page = compose(size, sheet);
    expect([page.wMm, page.hMm]).toEqual([layout.page.w, layout.page.h]);
    const groups = page.items.filter((i) => i.type === 'group' && i.items[0]?.type === 'clip');
    expect(groups).toHaveLength(layout.faces.length);
    layout.faces.forEach((f, n) => {
      const g = groups[n];
      if (g?.type !== 'group') throw new Error('no face');
      expect(g.rotate).toBe(f.rotated ? 180 : undefined);
      expect(g.x).toBeCloseTo(f.box.x + (f.rotated ? f.box.w : 0), 9);
      expect(g.y).toBeCloseTo(f.box.y + (f.rotated ? f.box.h : 0), 9);
      const clip = g.items[0];
      if (clip?.type !== 'clip') throw new Error('no clip');
      expect(clip.x).toBeCloseTo(-f.bleed.left, 9);
      expect(clip.y).toBeCloseTo(-f.bleed.top, 9);
      expect(clip.w).toBeCloseTo(f.box.w + f.bleed.left + f.bleed.right, 9);
      expect(clip.h).toBeCloseTo(f.box.h + f.bleed.top + f.bleed.bottom, 9);
    });
    const cuts = page.items.filter((i) => i.type === 'line' && i.color === '#000000');
    expect(cuts.map((c) => (c.type === 'line' ? [c.x1, c.y1, c.x2, c.y2] : []))).toEqual(
      layout.cuts,
    );
    const fold = page.items.filter((i) => i.type === 'line' && i.dash);
    expect(fold.length).toBe(layout.fold ? 2 : 0);
  });
});

describe('composer', () => {
  it('runs the colour of a bled face past its cut line', () => {
    const { widthMm: w, heightMm: h } = PAPER_SPECS.cr80;
    const page = compose('cr80', 'a4', { faces: [face(w, h), face(w, h)] });
    const g = page.items.find((i) => i.type === 'group' && i.items[0]?.type === 'clip');
    const clip = g?.type === 'group' ? g.items[0] : undefined;
    const rect = clip?.type === 'clip' ? clip.items[0] : undefined;
    expect(rect?.type === 'rect' && [rect.x, rect.y, rect.w]).toEqual([-1.5, -1.5, w + 3]);
  });

  it('puts the carrier below the faces', () => {
    const page = compose('cr80', 'a4');
    const header = page.items.find(
      (i) => i.type === 'text' && i.runs[0]?.text.startsWith('Harbour'),
    );
    expect(header?.type === 'text' && header.baseline).toBeGreaterThan(page.hMm / 2);
    expect(text(page.items)).toContain('Cut out the pass. Print at 100%.');
  });

  it('drops a carrier line that names a credential', () => {
    const page = compose('cr80', 'a4', {
      carrier: { brand: 'Harbour Lights', contact: [`Ref ${SCAN}`], meta: LOOKUP },
    });
    const all = text(page.items).join('|');
    expect(all).not.toContain(SCAN);
    expect(all).not.toContain(LOOKUP);
  });

  it('refuses a size with no home sheet', () => {
    expect(() => compose('a4', 'a4')).toThrow();
  });
});
