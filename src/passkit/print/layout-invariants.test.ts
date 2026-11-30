import { describe, expect, it } from 'vitest';
import { luminance } from '../template/paper-ink.ts';
import { inset, inside, overlaps, type Rect } from './box.ts';
import { DOT_MM, SAFE_MARGIN_MM, stockClass, TEXT_RANGE, TYPED_PT } from './check-types.ts';
import { layoutFaces, layoutScene } from './layout.ts';
import { ALTERNATE, EVERY, inputFor, SIGNATURE } from './layout-fixtures.ts';
import type { LayoutInput } from './layout-types.ts';
import { CARD_BLACK, INK } from './palette.ts';
import type { SceneItem } from './scene.ts';
import { formatOf } from './schema-base.ts';

const PT = 25.4 / 72;
const EPS = 1e-6;

/**
 * Bounding boxes of an item in page mm, through group offsets and quarter turns (the engine nests at
 * most one turn); text spans its ascent and descent. `textOnly` keeps text boxes alone.
 */
function bbox(item: SceneItem, dx = 0, dy = 0, rotate = 0, textOnly = false): Rect[] {
  const turn = (r: Rect): Rect => {
    if (rotate === 90) return { x: dx - r.y - r.h, y: dy + r.x, w: r.h, h: r.w };
    if (rotate === 270) return { x: dx + r.y, y: dy - r.x - r.w, w: r.h, h: r.w };
    return { x: dx + r.x, y: dy + r.y, w: r.w, h: r.h };
  };
  if (item.type === 'group')
    return item.items.flatMap((i) =>
      bbox(i, dx + item.x, dy + item.y, item.rotate ?? rotate, textOnly),
    );
  if (item.type === 'clip') return item.items.flatMap((i) => bbox(i, dx, dy, rotate, textOnly));
  if (item.type === 'text')
    return [turn({ x: item.x, y: item.baseline - 0.8 * item.size, w: item.width, h: item.size })];
  if (item.type === 'line' || textOnly) return [];
  return [turn(item)];
}

const textBoxes = (items: SceneItem[]) => items.flatMap((i) => bbox(i, 0, 0, 0, true));

function texts(items: SceneItem[]): Extract<SceneItem, { type: 'text' }>[] {
  return items.flatMap((i) =>
    i.type === 'text' ? [i] : i.type === 'group' || i.type === 'clip' ? texts(i.items) : [],
  );
}

/** Code tiles anywhere on a page: the paper rect drawn just before a code, offset by its groups. */
function tiles(items: SceneItem[], dx = 0, dy = 0): Rect[] {
  return items.flatMap((it, i) => {
    if (it.type === 'group') return tiles(it.items, dx + it.x, dy + it.y);
    const prev = items[i - 1];
    return it.type === 'code' && prev?.type === 'rect'
      ? [{ x: dx + prev.x, y: dy + prev.y, w: prev.w, h: prev.h }]
      : [];
  });
}

/** Every rect fill on a page, inside groups and clips too. */
function fills(items: SceneItem[]): string[] {
  return items.flatMap((i) => {
    if (i.type === 'group' || i.type === 'clip') return fills(i.items);
    if (i.type !== 'rect' || i.fill === undefined) return [];
    return typeof i.fill === 'string' ? [i.fill] : [i.fill.from, i.fill.to];
  });
}

/** Code symbols with their page offsets. */
function codes(items: SceneItem[], dx = 0, dy = 0): { x: number; y: number; module: number }[] {
  return items.flatMap((i) => {
    if (i.type === 'group') return codes(i.items, dx + i.x, dy + i.y);
    if (i.type === 'clip') return codes(i.items, dx, dy);
    return i.type === 'code' ? [{ x: dx + i.x, y: dy + i.y, module: i.module }] : [];
  });
}

const onGrid = (mm: number) => Math.abs(mm / DOT_MM - Math.round(mm / DOT_MM)) < 1e-6;

const pale = { pass: { bg: '#fff8dc', fg: '#fffacd', label: '#fff0f5' } };
const dark = { pass: { bg: '#000000', fg: '#050505', label: '#000000' } };
const CASES: [string, LayoutInput<string>][] = [
  ['signature card', inputFor(SIGNATURE, 'cr80')],
  ['signature solo', inputFor(SIGNATURE, 'cr80', { faces: 'front' })],
  ['signature half', inputFor(SIGNATURE, 'half')],
  ['alternate card', inputFor(ALTERNATE, 'cr80')],
  ['every card', inputFor(EVERY, 'cr80')],
  ['every solo', inputFor(EVERY, 'cr80', { faces: 'front' })],
  ['every half', inputFor(EVERY, 'half')],
  ['every card pale', inputFor(EVERY, 'cr80', { colours: pale })],
  ['every card black', inputFor(EVERY, 'cr80', { colours: dark })],
  ['every card mono', inputFor(EVERY, 'cr80', { mode: 'mono' })],
  ['every half mono', inputFor(EVERY, 'half', { mode: 'mono' })],
];

describe.each(CASES)('%s', (_, input) => {
  const scene = layoutScene(input);
  const faces = layoutFaces(input).faces;

  it('draws nothing over a code tile, and the tile is plain white', () => {
    for (const page of scene.pages) {
      const codes = page.items.flatMap((it, i) => (it.type === 'code' ? [i] : []));
      for (const at of codes) {
        const tile = page.items[at - 1];
        expect(tile?.type).toBe('rect');
        if (tile?.type !== 'rect') continue;
        expect(tile.fill).toBe('#ffffff');
        expect(tile.stroke).toBeUndefined();
        for (const later of page.items.slice(at + 1))
          if (later.type !== 'code' && !(later.type === 'rect' && later.fill === '#ffffff'))
            for (const b of bbox(later)) expect(overlaps(b, tile)).toBe(false);
      }
    }
  });

  it('keeps every text inside its box', () => {
    let seen = 0;
    for (const face of faces)
      for (const { placed, drawn } of face.slots)
        for (const b of textBoxes([...drawn.items, ...(drawn.top ?? [])])) {
          seen++;
          expect(inside(b, placed.rect, 0.01), `${placed.slot.id} ${JSON.stringify(b)}`).toBe(true);
        }
    expect(seen).toBeGreaterThan(0);
  });

  it('sets no text over a code tile', () => {
    for (const page of scene.pages) {
      const codes = tiles(page.items);
      for (const b of textBoxes(page.items))
        for (const tile of codes) expect(overlaps(b, tile)).toBe(false);
    }
  });

  it('sets small text, the typed code and labels under 7 pt in exact ink', () => {
    for (const face of faces)
      for (const { placed, drawn } of face.slots)
        for (const t of texts(drawn.items)) {
          if (t.size < 7 * PT - EPS) expect(t.color).toBe(INK);
          if (placed.slot.type === 'typed' && t.runs[0]?.face.startsWith('JetBrains'))
            expect(t.color).toBe(INK);
        }
  });

  const stock = stockClass(formatOf(input.size));

  it('keeps every text and code tile inside the safe zone', () => {
    for (const page of scene.pages) {
      const safe = inset({ x: 0, y: 0, w: page.wMm, h: page.hMm }, SAFE_MARGIN_MM[stock]);
      for (const b of [...textBoxes(page.items), ...tiles(page.items)])
        expect(inside(b, safe, 0.01), JSON.stringify(b)).toBe(true);
    }
  });

  it('puts every code on the 1/300 inch dot grid', () => {
    const all = scene.pages.flatMap((p) => codes(p.items));
    expect(all.length).toBeGreaterThan(0);
    for (const c of all) {
      expect(onGrid(c.x)).toBe(true);
      expect(onGrid(c.y)).toBe(true);
      expect(onGrid(c.module)).toBe(true);
    }
  });

  it('sets no text under the stock floor, and the typed code at its stock size', () => {
    for (const face of faces)
      for (const { placed, drawn } of face.slots)
        for (const t of texts([...drawn.items, ...(drawn.top ?? [])])) {
          expect(t.size).toBeGreaterThanOrEqual(TEXT_RANGE[stock].min * PT - EPS);
          if (placed.slot.type === 'typed' && t.runs[0]?.face.startsWith('JetBrains'))
            expect(t.size).toBeGreaterThanOrEqual(TYPED_PT[stock] * PT - EPS);
        }
  });

  it('never fills pure black on card stock, at any depth', () => {
    if (!input.size.startsWith('cr80') || input.mode === 'mono') return;
    for (const f of scene.pages.flatMap((p) => fills(p.items))) {
      expect(f).not.toBe(INK);
      expect(luminance(f)).toBeGreaterThanOrEqual(luminance(CARD_BLACK) - EPS);
    }
  });
});

describe('dark pass colours on card', () => {
  it('clamp the background fill to #141414', () => {
    const scene = layoutScene(inputFor(EVERY, 'cr80', { colours: dark }));
    const bg = scene.pages[0]?.items[0];
    expect(bg?.type === 'rect' && bg.fill).toBe(CARD_BLACK);
  });
});
