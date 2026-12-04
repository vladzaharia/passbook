import { describe, expect, it } from 'vitest';
import { layoutScene } from './layout.ts';
import { CLEAR_MIN_SEG, padded, ruledSegments, textBoxes } from './layout-clear.ts';
import { cardWith, drawnInput, MOTIFS } from './layout-drawn-fixtures.ts';
import type { Scene, SceneItem, SceneLine } from './scene.ts';
import type { PrintMotif } from './schema.ts';

const text = (id: string, role: string, box: object) => ({
  id,
  type: 'text',
  bind: { role },
  font: 'regular',
  size: [8, 7],
  colour: 'ink',
  box,
});
const field = (clear?: 'text') => ({
  id: 'ruled',
  type: 'motif',
  motif: 'ruled-dot',
  ink: 'mono',
  repeat: { gap: 3, angle: 0, opacity: 1 },
  box: { l: 0, t: 0, r: 0, b: 0 },
  ...(clear ? { clear } : {}),
});
const slots = (clear?: 'text', more: object[] = []) => [
  field(clear),
  text('a', 'title', { l: 10, t: 20, r: 30, h: 4 }),
  text('b', 'venue', { l: 10, t: 40, r: 50, h: 4 }),
  ...more,
];
const native = (clear?: 'text', more: object[] = []) => ({
  ...cardWith(slots(clear, more)),
  mono: 'native' as const,
});
const scene = (clear?: 'text', more: object[] = []): Scene<string> =>
  layoutScene(drawnInput(native(clear, more), { ink: 'mono', faces: 'both' }));

const flat = (items: SceneItem[], out: SceneItem[] = []): SceneItem[] => {
  for (const i of items) {
    out.push(i);
    if (i.type === 'clip' || i.type === 'group') flat(i.items, out);
  }
  return out;
};
const lines = (s: Scene<string>) =>
  flat(s.pages.flatMap((p) => p.items)).filter((i): i is SceneLine => i.type === 'line');
const hits = (l: SceneLine, r: { x: number; y: number; w: number; h: number }) =>
  Math.max(l.x1, l.x2) > r.x &&
  Math.min(l.x1, l.x2) < r.x + r.w &&
  Math.max(l.y1, l.y2) > r.y &&
  Math.min(l.y1, l.y2) < r.y + r.h;

describe('motif clear: text', () => {
  it('leaves no line inside any text item padded box', () => {
    const s = scene('text');
    const boxes = textBoxes(s.pages[0]?.items ?? []).map(padded);
    expect(boxes.length).toBeGreaterThanOrEqual(2);
    const ls = lines(s);
    expect(ls.length).toBeGreaterThan(0);
    for (const l of ls) for (const b of boxes) expect(hits(l, b)).toBe(false);
  });

  it('splits a line with text in the middle into two segments', () => {
    const s = scene('text');
    const box = textBoxes(s.pages[0]?.items ?? []).map(padded)[0];
    const crossing = lines(s).filter(
      (l) => l.y1 > (box?.y ?? 0) - 1.5 && l.y1 < (box?.y ?? 0) + (box?.h ?? 0) + 1.5,
    );
    const rows = new Set(crossing.map((l) => l.y1.toFixed(3)));
    expect(rows.size).toBeGreaterThan(0);
    // A row cut by a box that sits clear of both card edges has a piece each side.
    const cut = [...rows].filter((y) => crossing.filter((l) => l.y1.toFixed(3) === y).length >= 2);
    expect(cut.length).toBeGreaterThan(0);
  });

  it('leaves no stub: every segment is at least the minimum long', () => {
    // Two columns 2.5 mm apart: the gap between their padded boxes is closed, not a dash.
    const s = scene('text', [
      text('c', 'bring', { l: 40, t: 20, r: 20, h: 4 }),
      text('d', 'terms', { l: 62, t: 30, r: 2, h: 4 }),
    ]);
    const ls = lines(s);
    expect(ls.length).toBeGreaterThan(0);
    // Every cut piece is long enough; only a line no text met may be shorter (none is on this face).
    for (const l of ls)
      expect(Math.hypot(l.x2 - l.x1, l.y2 - l.y1) + 1e-9).toBeGreaterThanOrEqual(CLEAR_MIN_SEG);
  });

  it('drops the stub between two holes and keeps a long piece', () => {
    const ruling = {
      box: { x: 0, y: 0, w: 40, h: 3 },
      pitch: 3,
      angle: 0,
      lines: [{ at: 0.5, width: 0.1, color: '#000000' }],
      tile: 0.7,
      maxRows: 60,
    };
    const hole = (x: number, w: number) => ({ x, y: -5, w, h: 20 });
    // Holes at 5-15 and 16.5-30 leave a 1.5 mm gap (a stub), a 5 mm lead-in and a 10 mm tail.
    const out = ruledSegments({ ...ruling, holes: [hole(5, 10), hole(16.5, 13.5)] });
    const spans = out.filter((l) => l.y1 === out[0]?.y1).map((l) => [l.x1, l.x2]);
    expect(spans).toEqual([
      [0, 5],
      [30, 40],
    ]);
  });

  it('draws a line no text met at any length, a cut piece only from the minimum', () => {
    const ruling = {
      box: { x: 0, y: 0, w: 2.85, h: 3 },
      pitch: 3,
      angle: 0,
      lines: [{ at: 0.5, width: 0.1, color: '#000000' }],
      tile: 0.7,
      maxRows: 60,
    };
    // A strip narrower than the minimum, with no hole: its line draws whole.
    const whole = ruledSegments({ ...ruling, holes: [] });
    expect(whole).toHaveLength(1);
    expect(whole[0]?.x1).toBeCloseTo(0);
    expect(whole[0]?.x2).toBeCloseTo(2.85);
    // The same strip cut by a hole at its right end leaves a 1 mm piece: dropped.
    const cut = ruledSegments({ ...ruling, holes: [{ x: 1, y: -5, w: 10, h: 20 }] });
    expect(cut).toEqual([]);
  });

  it('leaves a motif that is not a full-width ruling whole', () => {
    const dash: PrintMotif = {
      id: 'dash',
      aliases: [],
      paths: [{ d: 'M10 50 H60', role: 'ink', fill: false, stroke: 4 }],
    };
    const dashed = (clear?: 'text') =>
      layoutScene({
        ...drawnInput(
          {
            ...cardWith([{ ...field(clear), motif: 'dash' }, ...slots().slice(1)]),
            mono: 'native' as const,
          },
          { ink: 'mono', faces: 'both' },
        ),
        motifs: new Map<string, PrintMotif>([...MOTIFS, ['dash', dash]]),
      });
    expect(lines(dashed('text'))).toEqual([]);
    expect(dashed('text')).toEqual(dashed());
  });

  it('moves the cut-outs with the content the fitter drew', () => {
    const short = drawnInput(native('text'), { ink: 'mono', faces: 'both' });
    const long = {
      ...short,
      content: { ...short.content, roles: { ...short.content.roles, title: 'W'.repeat(14) } },
    };
    expect(lines(layoutScene(long))).not.toEqual(lines(layoutScene(short)));
  });

  it('absent leaves the scene as it was: the whole ruling, no line items', () => {
    const before = scene();
    expect(lines(before)).toEqual([]);
    expect(JSON.stringify(before)).toContain('"repeat"');
    // The same design with `clear` is a different scene: the line items replace the repeated rows.
    expect(scene('text')).not.toEqual(before);
    expect(lines(scene('text')).length).toBeGreaterThan(0);
  });
});
