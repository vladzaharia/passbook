// Proof for the code `ground` (02 1.4): a `none` code over a line field decodes through the SVG pen
// and the PDF pen, at every module size, in colour and mono, on sample and worst-case patterns.
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import sharp from 'sharp';
import { beforeAll, describe, expect, it, vi } from 'vitest';
import { prepareZXingModule, readBarcodes } from 'zxing-wasm/reader';
import { DOT_MM, doorDots, QR_QUIET } from '../../passkit/print/check-types.ts';
import {
  GROUND_MAX_LINE_MODULE,
  GROUND_MAX_OPACITY,
  GROUND_NONE_MIN_DOTS,
} from '../../passkit/print/ground-rule.ts';
import type { Scene, SceneItem } from '../../passkit/print/scene.ts';
import { DEMO_PRINT_CODE } from '../../shared/print-code.ts';
import { codeShapes, readPdf } from '../../worker/modules/prints/pdf-read.ts';
import { renderScene } from '../../worker/modules/prints/pdf-scene.ts';
import { type Drawn, issues, type Setup, sceneOf, WORST_CODE } from './code-ground-fixtures.ts';
import { SceneSvg } from './scene-svg.tsx';

// The decode matrix draws `none`: it stands in for the SMART-21 proof (the rule's own fallback is
// tested in code-ground-rules.test.ts, unmocked).
vi.mock('../../passkit/print/ground-rule.ts', async (orig) => ({
  ...(await orig<typeof import('../../passkit/print/ground-rule.ts')>()),
  GROUND_NONE_PROVEN: true,
}));

const require = createRequire(import.meta.url);
const assets = {
  fetch: async (req: Request) =>
    new Response(
      readFileSync(join(import.meta.dirname, '../../../public', new URL(req.url).pathname)),
    ),
} as Parameters<typeof renderScene>[1]['assets'];

beforeAll(async () => {
  await prepareZXingModule({
    overrides: {
      wasmBinary: readFileSync(require.resolve('zxing-wasm/reader/zxing_reader.wasm'))
        .buffer as ArrayBuffer,
    },
    fireImmediately: true,
  });
});

const svgOf = (scene: Scene<Drawn>, extra = '') =>
  renderToStaticMarkup(
    createElement(SceneSvg, { scene: scene as never, page: 0, label: 'p' }),
  ).replace('</svg>', `${extra}</svg>`);

const without = (scene: Scene<Drawn>): Scene<Drawn> => ({
  ...scene,
  pages: scene.pages.map((p) => ({
    ...p,
    items: p.items.filter((i: SceneItem<Drawn>) => i.type !== 'code'),
  })),
});

interface Raster {
  data: Buffer;
  width: number;
  height: number;
  /** The code's tile in px. */
  tile: { x: number; y: number; w: number; h: number };
}

const DPI = 300;
const px = (mm: number) => (mm / 25.4) * DPI;

async function raster(svg: string, scene: Scene<Drawn>, worn: boolean): Promise<Raster> {
  const code = scene.pages[0]?.items.find((i) => i.type === 'code');
  if (code?.type !== 'code') throw new Error('no code drawn');
  const q = QR_QUIET * code.module;
  const tile = {
    x: px(code.x - q),
    y: px(code.y - q),
    w: px(code.w + 2 * q),
    h: px(code.h + 2 * q),
  };
  const wPx = Math.round(px(scene.pages[0]?.wMm ?? 0));
  let img = sharp(Buffer.from(svg), { density: DPI })
    .resize({ width: wPx })
    .flatten({ background: '#ffffff' });
  const { data, info } = await img.raw().toBuffer({ resolveWithObject: true });
  img = sharp(data, { raw: { width: info.width, height: info.height, channels: info.channels } });
  if (worn) img = img.blur(px(0.13)).linear(0.7, 38);
  const out = await img.greyscale().raw().toBuffer({ resolveWithObject: true });
  return { data: out.data, width: out.info.width, height: out.info.height, tile };
}

async function decode(r: Raster): Promise<string | undefined> {
  const pad = 20;
  const [x, y] = [Math.max(0, Math.floor(r.tile.x - pad)), Math.max(0, Math.floor(r.tile.y - pad))];
  const [w, h] = [
    Math.min(r.width - x, Math.ceil(r.tile.w + 2 * pad)),
    Math.min(r.height - y, Math.ceil(r.tile.h + 2 * pad)),
  ];
  const rgba = new Uint8ClampedArray(w * h * 4);
  for (let row = 0; row < h; row++)
    for (let col = 0; col < w; col++) {
      const v = r.data[(y + row) * r.width + x + col] ?? 255;
      rgba.set([v, v, v, 255], (row * w + col) * 4);
    }
  const [hit] = await readBarcodes(
    { data: rgba, width: w, height: h, colorSpace: 'srgb' },
    { formats: ['QRCode'], tryHarder: true, maxNumberOfSymbols: 1 },
  );
  return hit?.text;
}

/** The darkest grey inside the quiet zone ring of the tile (0 to 255). */
function quietMin(r: Raster, module: number): number {
  const q = px(QR_QUIET * module);
  let min = 255;
  for (let row = Math.ceil(r.tile.y) + 2; row < r.tile.y + r.tile.h - 2; row++)
    for (let col = Math.ceil(r.tile.x) + 2; col < r.tile.x + r.tile.w - 2; col++) {
      const inRing =
        col < r.tile.x + q - 1 ||
        col >= r.tile.x + r.tile.w - q + 1 ||
        row < r.tile.y + q - 1 ||
        row >= r.tile.y + r.tile.h - q + 1;
      if (inRing) min = Math.min(min, r.data[row * r.width + col] ?? 255);
    }
  return min;
}

const MATRIX: Pick<Setup, 'size' | 'format' | 'dots'>[] = [
  { size: 'cr80', format: 'card-landscape', dots: doorDots('card', true) },
  { size: 'cr80', format: 'card-landscape', dots: doorDots('card', true) + 2 },
  { size: 'half', format: 'half', dots: doorDots('half', false) },
  { size: 'half', format: 'half', dots: doorDots('half', false) + 5 },
];
/** Lines of whole dots: one for the sample, the most the rule allows for the worst case. */
const looks = (dots: number) =>
  [
    ['sample', { line: 1 / dots, opacity: 0.1 }],
    [
      'worst',
      { line: Math.floor(GROUND_MAX_LINE_MODULE * dots) / dots, opacity: GROUND_MAX_OPACITY },
    ],
  ] as const;

/** White rects the size of the code's tile (or its symbol): a plate drawn by any means. */
function whitePlates(scene: Scene<Drawn>, cs: { x: number; y: number; w: number; module: number }) {
  const q = QR_QUIET * cs.module;
  const sizes = [cs.w, cs.w + 2 * q];
  const flat = (items: SceneItem[]): SceneItem[] =>
    items.flatMap((i) => (i.type === 'clip' || i.type === 'group' ? flat(i.items) : [i]));
  return flat(scene.pages[0]?.items ?? []).filter(
    (i) =>
      i.type === 'rect' &&
      typeof i.fill === 'string' &&
      i.fill.toLowerCase() === '#ffffff' &&
      sizes.some((w) => Math.abs(i.w - w) < DOT_MM && Math.abs(i.h - w) < DOT_MM),
  );
}

describe.each(['none', 'well', 'plate'] as const)(
  'a code with ground %s over a line field',
  (ground) => {
    for (const m of MATRIX.filter((x) => ground !== 'none' || x.dots >= GROUND_NONE_MIN_DOTS))
      for (const [label, look] of looks(m.dots))
        for (const ink of ['colour', 'mono'] as const) {
          const s: Setup = { ...m, ...look, ground };
          it(`${m.size} ${m.dots} dots ${label} ${ink}: passes the check and decodes (SVG, worn, PDF)`, async () => {
            expect(issues(s)).toEqual([]);
            const value = label === 'worst' ? WORST_CODE : DEMO_PRINT_CODE;
            const scene = sceneOf(s, ink, value);
            const code = scene.pages[0]?.items.find((i) => i.type === 'code');
            if (ground === 'plate') expect(code).not.toHaveProperty('clear');
            else expect(code).toMatchObject({ role: 'door', clear: true });
            const moduleMm = m.dots * DOT_MM;
            // The real SVG pen.
            const clean = await raster(svgOf(scene), scene, false);
            expect(await decode(clean)).toBe(value);
            // The quiet zone stays light: colour at L* 80 or above (grey 204), mono pure paper.
            expect(quietMin(clean, moduleMm)).toBeGreaterThanOrEqual(
              ink === 'mono' || ground === 'plate' ? 250 : 200,
            );
            const worn = await raster(svgOf(scene), scene, true);
            expect(await decode(worn)).toBe(value);
            // The real PDF pen, at its own scale and position (pt to mm only): the code sits where
            // the scene puts it, and the modules lie over the face's own ground.
            const bytes = await renderScene(
              { ...scene, pages: scene.pages.map((p) => ({ ...p, items: [LABEL, ...p.items] })) },
              { assets, mono: ink === 'mono' },
            );
            const [page] = await readPdf(bytes);
            const shapes = codeShapes(page as never);
            const cs = code as { x: number; y: number; w: number; module: number };
            const mm = 25.4 / 72;
            const polys = shapes?.polygons ?? [];
            expect(polys.length).toBeGreaterThan(0);
            const xs = polys.flat().map((pt) => pt[0] * mm);
            const hMm = scene.pages[0]?.hMm ?? 0;
            const ys = polys.flat().map((pt) => hMm - pt[1] * mm);
            expect(Math.abs(Math.min(...ys) - cs.y)).toBeLessThan(DOT_MM);
            expect(Math.abs(Math.min(...xs) - cs.x)).toBeLessThan(DOT_MM);
            expect(Math.abs(Math.max(...xs) - Math.min(...xs) - cs.w)).toBeLessThan(DOT_MM);
            expect(Math.abs(Math.max(...ys) - Math.min(...ys) - cs.w)).toBeLessThan(DOT_MM);
            const box = shapes?.box;
            if (ground === 'plate') {
              expect(box).toBeDefined();
              expect((box?.w ?? 0) * mm).toBeGreaterThanOrEqual(cs.w - DOT_MM);
            } else if (box) {
              // Whatever rect precedes the block is not a white plate the size of the tile.
              const q = QR_QUIET * cs.module;
              const [bx, bw] = [box.x * mm, box.w * mm];
              expect(
                Math.abs(bx - (cs.x - q)) < DOT_MM && Math.abs(bw - (cs.w + 2 * q)) < DOT_MM,
              ).toBe(false);
              expect(Math.abs(bx - cs.x) < DOT_MM && Math.abs(bw - cs.w) < DOT_MM).toBe(false);
            }
            if (ground !== 'plate') expect(whitePlates(scene, cs)).toEqual([]);
            const d = polys
              .map(
                (poly) =>
                  `${poly.map(([x, y], i) => `${i ? 'L' : 'M'}${(x * mm).toFixed(4)} ${(hMm - y * mm).toFixed(4)}`).join('')}Z`,
              )
              .join('');
            const overlay = `<path d="${d}" fill="#000" fill-rule="${shapes?.evenOdd ? 'evenodd' : 'nonzero'}"/>`;
            const viaPdf = await raster(svgOf(without(scene), overlay), scene, false);
            expect(await decode(viaPdf)).toBe(value);
            expect(await decode(await raster(svgOf(without(scene), overlay), scene, true))).toBe(
              value,
            );
          }, 60_000);
        }
  },
);

describe('the plate and the mono cut-out', () => {
  const half: Setup = { size: 'half', format: 'half', dots: 15, line: 1 / 15, opacity: 0.1 };

  it('keeps the plate by default: a white tile and a symbol with its white box', () => {
    const items = sceneOf(half, 'colour', DEMO_PRINT_CODE).pages[0]?.items ?? [];
    const code = items.find((i) => i.type === 'code');
    expect(code).not.toHaveProperty('clear');
    const cs = code as { x: number; y: number; w: number; module: number };
    const tile = { x: cs.x - QR_QUIET * cs.module, w: cs.w + 2 * QR_QUIET * cs.module };
    const plate = items.find(
      (i) => i.type === 'rect' && i.fill === '#ffffff' && Math.abs(i.w - tile.w) < DOT_MM,
    );
    expect(plate).toMatchObject({ x: expect.closeTo(tile.x, 3), h: expect.closeTo(tile.w, 3) });
  });

  it('cuts the Test watermark around a well or none tile, and not around a plate', () => {
    const run = (ground: Setup['ground']) => {
      const items =
        sceneOf({ ...half, ground, mode: 'test' }, 'colour', DEMO_PRINT_CODE).pages[0]?.items ?? [];
      const code = items.find((i) => i.type === 'code') as {
        x: number;
        y: number;
        w: number;
        module: number;
      };
      const q = QR_QUIET * code.module;
      const tile = { x: code.x - q, y: code.y - q, w: code.w + 2 * q, h: code.w + 2 * q };
      const isMark = (x: SceneItem) =>
        x.type === 'group' && x.items.some((y) => y.type === 'text' && y.outline);
      const marks = items.filter((i) => i.type === 'clip' && i.items.some(isMark));
      return marks.filter(
        (m) =>
          m.type === 'clip' &&
          m.x < tile.x + tile.w - 1e-6 &&
          tile.x < m.x + m.w - 1e-6 &&
          m.y < tile.y + tile.h - 1e-6 &&
          tile.y < m.y + m.h - 1e-6,
      );
    };
    expect(run('plate').length).toBeGreaterThan(0);
    expect(run('well')).toEqual([]);
    expect(run('none')).toEqual([]);
  });

  it('draws no mono pattern inside the tile, and keeps it outside', () => {
    const s: Setup = { ...half, ground: 'none' };
    const clips = (sceneOf(s, 'mono', DEMO_PRINT_CODE).pages[0]?.items ?? []).filter(
      (i) => i.type === 'clip',
    );
    expect(clips).toHaveLength(4);
    const colour = (sceneOf(s, 'colour', DEMO_PRINT_CODE).pages[0]?.items ?? []).filter(
      (i) => i.type === 'clip',
    );
    expect(colour).toHaveLength(1);
  });
});

const LABEL: SceneItem<Drawn> = {
  type: 'text',
  x: 1,
  baseline: 3,
  width: 1,
  size: 2,
  color: '#000000',
  letterSpacing: 0,
  runs: [{ text: 'x', face: 'Rubik-Regular' }],
};
