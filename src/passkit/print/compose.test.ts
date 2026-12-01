/** The home sheet composer places faces exactly where `sheetLayout` says (02 1.3, 1.10). */
import { describe, expect, it } from 'vitest';
import { sheetLayout } from '../template/paper-geometry.ts';
import {
  PAPER_SHEETS,
  PAPER_SIZES,
  PAPER_SPECS,
  SHEET_MARGIN_MM,
  sheetApplies,
  sheetFits,
} from '../template/paper-sizes.ts';
import { ComposeError, composeSheet } from './compose.ts';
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
    faces: sheetLayout(size, sheet).faces.map((f) => face(f.box.w, f.box.h)),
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

const HOMED = PAPER_SIZES.filter(
  (z) => sheetApplies(z) && PAPER_SHEETS.some((s) => sheetFits(z, s)),
);

describe.each(HOMED)('%s', (size) => {
  it.each(PAPER_SHEETS.filter((s) => sheetFits(size, s)))('on %s equals sheetLayout', (sheet) => {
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

describe.each(HOMED)('%s scissors', (size) => {
  it.each(PAPER_SHEETS.filter((s) => sheetFits(size, s)))(
    'on %s touch no face or bleed and stay on the sheet',
    (sheet) => {
      const layout = sheetLayout(size, sheet);
      const page = compose(size, sheet);
      const glyph = page.items.find((i) => i.type === 'path');
      if (glyph?.type !== 'path') throw new Error('no scissors');
      expect(glyph.x).toBeGreaterThanOrEqual(0);
      expect(glyph.y).toBeGreaterThanOrEqual(0);
      expect(glyph.x + glyph.w).toBeLessThanOrEqual(page.wMm + 1e-9);
      expect(glyph.y + glyph.h).toBeLessThanOrEqual(page.hMm + 1e-9);
      for (const f of layout.faces) {
        const { box, bleed } = f;
        const hit =
          glyph.x < box.x + box.w + bleed.right &&
          glyph.x + glyph.w > box.x - bleed.left &&
          glyph.y < box.y + box.h + bleed.bottom &&
          glyph.y + glyph.h > box.y - bleed.top;
        expect(hit).toBe(false);
      }
    },
  );
});

describe.each(HOMED)('%s margins', (size) => {
  it.each(PAPER_SHEETS.filter((s) => sheetFits(size, s)))(
    'on %s keep faces, bleed and cut marks clear of the edge',
    (sheet) => {
      const { page, faces, cuts } = sheetLayout(size, sheet);
      for (const { box, bleed } of faces) {
        expect(box.x - bleed.left).toBeGreaterThanOrEqual(SHEET_MARGIN_MM - 1e-9);
        expect(page.w - (box.x + box.w + bleed.right)).toBeGreaterThanOrEqual(
          SHEET_MARGIN_MM - 1e-9,
        );
      }
      for (const [x1, , x2] of cuts) {
        expect(Math.min(x1, x2)).toBeGreaterThan(0);
        expect(Math.max(x1, x2)).toBeLessThan(page.w);
      }
    },
  );
});

describe('composer', () => {
  it('runs the colour of a bled face past its cut line', () => {
    const { widthMm: w } = PAPER_SPECS.cr80;
    const page = compose('cr80', 'a4');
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

  it('keeps every text line out of the 12 mm edge margin', () => {
    for (const size of PAPER_SIZES.filter(sheetApplies)) {
      const page = compose(size, 'letter');
      for (const t of page.items) {
        if (t.type !== 'text') continue;
        expect(t.x).toBeGreaterThanOrEqual(12 - 1e-6);
        expect(t.x + t.width).toBeLessThanOrEqual(page.wMm - 12 + 1e-6);
        expect(t.baseline).toBeLessThanOrEqual(page.hMm - 12 + 1e-6);
      }
    }
  });

  it('drops the whole carrier when a capability URL is split over two contact lines', () => {
    const cut = Math.floor(CAP_URL.length / 2);
    const page = compose('cr80', 'a4', {
      carrier: {
        brand: 'Harbour Lights',
        contact: [CAP_URL.slice(0, cut), CAP_URL.slice(cut)],
        meta: 'Print 2',
      },
    });
    const all = text(page.items).join('|');
    expect(all).not.toContain(CAP_URL.slice(0, cut));
    expect(all).not.toContain('Harbour Lights');
  });

  it('refuses a face count or size that does not match the sheet', () => {
    expect(() => compose('cr80', 'a4', { faces: [face(85.6, 54)] })).toThrow(ComposeError);
    expect(() => compose('cr80', 'a4', { faces: [face(10, 10), face(10, 10)] })).toThrow(
      ComposeError,
    );
    expect(() => compose('stub', 'a4', { faces: [face(139.7, 50.8), face(139.7, 50.8)] })).toThrow(
      ComposeError,
    );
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
