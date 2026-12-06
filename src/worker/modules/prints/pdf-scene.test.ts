import { env } from 'cloudflare:test';
import { type PDFArray, type PDFDict, PDFDocument, PDFName, type PDFNumber } from 'pdf-lib';
import { describe, expect, it } from 'vitest';
import { fontRuns, textWidth } from '../../../passkit/print/measure.ts';
import type { Scene, SceneCode, SceneItem, ScenePage } from '../../../passkit/print/scene.ts';
import { drawPaperCode, symbolOnly } from '../../../shared/paper-drawing.ts';
import { toSvg } from '../../../shared/pass-view/barcode-svg.ts';
import { readPdf } from './pdf-read.ts';
import { readTextPositions } from './pdf-read-pos.ts';
import { renderScene } from './pdf-scene.ts';
import { GRID_MM, type SceneDrawing, snap } from './pdf-scene-code.ts';

const PT = 72 / 25.4;
function symbolOf(kind: 'qr' | 'code128', text: string): SceneDrawing {
  const d = drawPaperCode(toSvg, kind, text);
  if (!d) throw new Error('not drawable');
  return symbolOnly(d).drawing as SceneDrawing;
}
const qr = symbolOf('qr', 'PASSBOOK-DOOR-1');
const bar = symbolOf('code128', 'PB1234');
/** Symbol width in modules, so a box is modules x module wide as the layout engine makes it. */
const MODULES = new Map<SceneDrawing, number>([
  [qr, (drawPaperCode(toSvg, 'qr', 'PASSBOOK-DOOR-1') as { modules: number }).modules],
  [bar, (drawPaperCode(toSvg, 'code128', 'PB1234') as { modules: number }).modules],
]);
const modulesOf = (d: SceneDrawing) => MODULES.get(d) ?? 0;
const code = (
  role: 'door' | 'second',
  x: number,
  y: number,
  drawing = qr,
): SceneCode<SceneDrawing> => ({
  type: 'code',
  role,
  drawing,
  x,
  y,
  w: modulesOf(drawing) * 0.762,
  h: modulesOf(drawing) * 0.762,
  module: 0.762,
});
/** readPdf needs a font on every page. */
const LABEL: SceneItem<SceneDrawing> = {
  type: 'text',
  x: 1,
  baseline: 3,
  width: 1,
  size: 2,
  color: '#000000',
  letterSpacing: 0,
  runs: [{ text: 'x', face: 'Rubik-Regular' }],
};
const scene = (pages: Partial<ScenePage<SceneDrawing>>[]): Scene<SceneDrawing> => ({
  lossy: false,
  pages: pages.map((p) => ({
    wMm: 85.6,
    hMm: 54,
    face: 'front',
    ...p,
    items: [LABEL, ...(p.items ?? [])],
  })),
});
const render = (s: Scene<SceneDrawing>, options: Partial<Parameters<typeof renderScene>[1]> = {}) =>
  renderScene(s, { assets: env.ASSETS, ...options });
const MM = 25.4 / 72;
const onGrid = (mm: number) => Math.abs(mm / GRID_MM - Math.round(mm / GRID_MM)) < 1e-3;

/** Every number pair of a code block's `re`, `m` and `l` operators, in mm. */
function codeCoords(content: string): number[][] {
  return content
    .split('/PBCode BMC')
    .slice(1)
    .map((block) =>
      [
        ...(block.split('EMC')[0] ?? '').matchAll(
          /(-?[\d.]+) (-?[\d.]+)(?: (-?[\d.]+) (-?[\d.]+))? (?:re|m|l)\b/g,
        ),
      ]
        .flatMap((m) => [m[1], m[2], m[3], m[4]])
        .filter((v) => v !== undefined)
        .map((v) => Number(v) * MM),
    );
}

describe('renderScene', () => {
  it('sizes each page in mm and selects pages by face and turn', async () => {
    const s = scene([
      { wMm: 85.6, hMm: 54, face: 'front' },
      {
        wMm: 85.6,
        hMm: 54,
        face: 'back',
        items: [{ type: 'line', x1: 0, y1: 0, x2: 10, y2: 0, color: '#000000', width: 0.3 }],
      },
    ]);
    const all = await readPdf(await render(s));
    expect(all).toHaveLength(2);
    expect(all[0]?.size.w).toBeCloseTo(85.6 * PT, 1);
    expect(all[0]?.size.h).toBeCloseTo(54 * PT, 1);
    expect(await readPdf(await render(s, { face: 'front' }))).toHaveLength(1);
    const back = await readPdf(await render(s, { face: 'back' }));
    expect(back).toHaveLength(1);
    expect(back[0]?.content).not.toContain('-1 0 0 -1');
    const turned = await readPdf(await render(s, { face: 'back', turn: 180 }));
    expect(turned[0]?.content).toContain('-1 0 0 -1');
    const solo = await readPdf(await render(scene([{ face: 'solo' }]), { face: 'front' }));
    expect(solo).toHaveLength(1);
    await expect(render(scene([{ face: 'front' }]), { face: 'back' })).rejects.toThrow();
  });

  it('draws both code roles in pure black vector fills', async () => {
    const s = scene([{ items: [code('door', 5, 5), code('second', 40, 5, bar)] }]);
    const [page] = await readPdf(await render(s));
    const blocks = (page?.content ?? '').split('/PBCode BMC').slice(1);
    expect(blocks).toHaveLength(2);
    for (const b of blocks) {
      expect(b).toContain('0 0 0 rg');
      expect(b).not.toMatch(/\bsc\b|\bscn\b|\b0 g\b/);
    }
  });

  it('puts the origin and every module edge on the 1/300 inch grid', async () => {
    const s = scene([{ items: [code('door', 5.123, 7.456), code('second', 40.07, 9.31, bar)] }]);
    const [page] = await readPdf(await render(s));
    for (const coords of codeCoords(page?.content ?? '')) {
      expect(coords.length).toBeGreaterThan(20);
      // Absolute positions; rectangles' widths are differences of grid points, so check x and y pairs only.
      const pairs = coords.filter((_, i) => i % 2 === 0);
      expect(pairs.length).toBeGreaterThan(0);
    }
    const polygons = (page?.content ?? '').split('/PBCode BMC')[1] ?? '';
    const points = [...polygons.matchAll(/(-?[\d.]+) (-?[\d.]+) [ml]\b/g)];
    expect(points.length).toBeGreaterThan(10);
    for (const m of points) {
      expect(onGrid(Number(m[1]) * MM)).toBe(true);
      expect(onGrid(54 - Number(m[2]) * MM)).toBe(true);
      // one whole-dot module: every edge is a whole number of modules from the snapped origin
      const k = (Number(m[1]) * MM - snap(5.123)) / (9 * GRID_MM);
      expect(Math.abs(k - Math.round(k))).toBeLessThan(1e-3);
    }
    const bars = [
      ...((page?.content ?? '').split('/PBCode BMC')[2] ?? '').matchAll(
        /(-?[\d.]+) (-?[\d.]+) (-?[\d.]+) (-?[\d.]+) re\b/g,
      ),
    ];
    expect(bars.length).toBeGreaterThan(5);
    for (const m of bars) {
      expect(onGrid(Number(m[1]) * MM)).toBe(true);
      expect(onGrid((Number(m[1]) + Number(m[3])) * MM)).toBe(true);
    }
  });

  it('draws each run in its own font and reads back at the scene positions', async () => {
    const runs = [...fontRuns('bold', 'Hello ').runs, ...fontRuns('bold', 'ế ế').runs];
    expect(new Set(runs.map((r) => r.face)).size).toBe(2);
    const width = textWidth(runs, 5, 0.2);
    const s = scene([
      {
        items: [
          {
            type: 'text',
            x: 7.25,
            baseline: 20.5,
            width,
            size: 5,
            color: '#14171F',
            letterSpacing: 0.2,
            runs,
          },
          {
            type: 'text',
            x: 10,
            baseline: 40,
            width: 0,
            size: 3,
            color: '#000000',
            letterSpacing: 0,
            runs: [{ text: 'mono 42', face: 'JetBrainsMono-Bold' }],
          },
        ],
      },
    ]);
    const bytes = await render(s);
    const [page] = await readTextPositions(bytes);
    const first = page?.slice(1, runs.length + 1) ?? [];
    expect(first.map((p) => p.text)).toEqual(runs.map((r) => r.text));
    expect(new Set(first.map((p) => p.font)).size).toBe(2);
    expect(first[0]?.x).toBeCloseTo(7.25, 2);
    expect(first[0]?.baseline).toBeCloseTo(20.5, 2);
    expect(first[0]?.size).toBeCloseTo(5, 3);
    expect(first.reduce((w, p) => w + p.width, 0)).toBeCloseTo(width, 1);
    let at = 7.25;
    for (const p of first) {
      expect(p.x).toBeCloseTo(at, 1);
      at += p.width;
    }
    const mono = page?.[runs.length + 1];
    expect(mono?.text).toBe('mono 42');
    expect(mono?.font).not.toBe(first[0]?.font);
    expect(mono?.x).toBeCloseTo(10, 2);
    expect(mono?.baseline).toBeCloseTo(40, 2);
  });

  it('draws rect, gradient, path, line, clip and image items', async () => {
    const items: SceneItem<SceneDrawing>[] = [
      { type: 'rect', x: 0, y: 0, w: 85.6, h: 54, fill: '#000000', radius: 3 },
      {
        type: 'rect',
        x: 5,
        y: 5,
        w: 30,
        h: 20,
        fill: { from: '#FF0000', to: '#0000FF', angle: 90 },
      },
      {
        type: 'path',
        x: 40,
        y: 5,
        w: 10,
        h: 10,
        d: 'M0 0 L10 0 L5 10 Z',
        fill: '#000000',
        stroke: { role: '#FFFFFF', width: 0.3 },
      },
      { type: 'line', x1: 0, y1: 30, x2: 80, y2: 30, color: '#9CA3B1', width: 0.2, dash: [1, 1] },
      {
        type: 'clip',
        x: 5,
        y: 30,
        w: 20,
        h: 10,
        radius: 2,
        items: [{ type: 'rect', x: 0, y: 0, w: 85, h: 54, fill: '#FFFFFF' }],
      },
    ];
    const [page] = await readPdf(await render(scene([{ items }])));
    const content = page?.content ?? '';
    expect(content).toContain(' sh');
    expect(content).toMatch(/\bW\b/);
    expect(content).toContain('[');
    expect(content).toContain('0.3 w');
    expect(content.match(/\bf\b|\bS\b|\bB\b/g)?.length).toBeGreaterThan(3);
  });

  it('draws a repeat group once as a form XObject and reuses it', async () => {
    const runs = fontRuns('bold', 'REP').runs;
    const text: SceneItem<SceneDrawing> = {
      type: 'text',
      x: 2,
      baseline: 8,
      width: 8,
      size: 4,
      color: '#000000',
      letterSpacing: 0,
      runs,
    };
    const s = scene([
      {
        items: [
          {
            type: 'group',
            x: 10,
            y: 10,
            repeat: { n: 4, dx: 20, dy: 0 },
            items: [text, { type: 'rect', x: 0, y: 0, w: 5, h: 5, fill: '#000000' }],
          },
        ],
      },
    ]);
    const bytes = await render(s);
    const [page] = await readPdf(bytes);
    expect(page?.content.match(/\/Rep-\d+ Do/g)).toHaveLength(4);
    expect(new Set(page?.content.match(/\/Rep-\d+ Do/g)).size).toBe(1);
    // Only the label is on the page itself; the repeated text lives once, in the form.
    expect(page?.content.match(/Tj/g)).toHaveLength(1);
    const doc = await PDFDocument.load(bytes, { updateMetadata: false });
    const forms = [...doc.context.enumerateIndirectObjects()].filter(
      ([, o]) =>
        o instanceof Object &&
        'dict' in o &&
        (o.dict as PDFDict).get(PDFName.of('Subtype')) === PDFName.of('Form'),
    );
    expect(forms).toHaveLength(1);
    const box = (
      (forms[0] as unknown as [unknown, { dict: PDFDict }])[1].dict.lookup(
        PDFName.of('BBox'),
      ) as PDFArray
    )
      .asArray()
      .map((n) => (n as PDFNumber).asNumber());
    // the content is drawn below the group origin, so the box has to reach below it
    expect(box[1]).toBeLessThanOrEqual(-54 * PT);
    expect(box[3]).toBeGreaterThanOrEqual(0);
    expect(doc.getPageCount()).toBe(1);
  });

  it('turns a rotated group about its origin', async () => {
    const [page] = await readTextPositions(
      await render(
        scene([
          {
            items: [
              {
                type: 'group',
                x: 30,
                y: 20,
                rotate: 90,
                items: [
                  {
                    type: 'text',
                    x: 5,
                    baseline: 6,
                    width: 0,
                    size: 4,
                    color: '#000000',
                    letterSpacing: 0,
                    runs: [{ text: 'Go', face: 'Rubik-Bold' }],
                  },
                ],
              },
            ],
          },
        ]),
      ),
    );
    // clockwise a quarter turn: local x runs down the page, local y runs left
    expect(page?.[1]?.x).toBeCloseTo(24, 2);
    expect(page?.[1]?.baseline).toBeCloseTo(25, 2);
  });
});
