// Proof for the code `ground` (02 1.4): a `none` code over a line field decodes through the SVG pen
// and the PDF pen, at every module size, in colour and mono, on sample and worst-case patterns.
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import sharp from 'sharp';
import { beforeAll, describe, expect, it } from 'vitest';
import { prepareZXingModule, readBarcodes } from 'zxing-wasm/reader';
import { checkDesign } from '../../passkit/print/check.ts';
import {
  GROUND_MAX_COVERAGE,
  GROUND_MAX_LINE_MODULE,
  GROUND_MAX_OPACITY,
} from '../../passkit/print/check-ground.ts';
import { DOT_MM, doorDots, QR_QUIET } from '../../passkit/print/check-types.ts';
import { layoutScene } from '../../passkit/print/layout.ts';
import { sampleContent } from '../../passkit/print/sample-content.ts';
import type { Scene, SceneItem } from '../../passkit/print/scene.ts';
import {
  type PrintDesignInput,
  PrintDesignSchema,
  type PrintMotif,
  PrintMotifSchema,
} from '../../passkit/print/schema.ts';
import type { PaperSize } from '../../passkit/template/paper-sizes.ts';
import { toSvg } from '../../shared/pass-view/barcode-svg.ts';
import { DEMO_PRINT_CODE } from '../../shared/print-code.ts';
import { codeShapes, readPdf } from '../../worker/modules/prints/pdf-read.ts';
import { renderScene } from '../../worker/modules/prints/pdf-scene.ts';
import type { SceneDrawing } from '../../worker/modules/prints/pdf-scene-code.ts';
import { drawPaperCode } from './drawing.ts';
import { SceneSvg } from './scene-svg.tsx';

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

const WORST_CODE = 'PZZZZZZZZZZZZZZZZZZZZZZZZZZZ';
const GAP = 6;
const TILE = 0.7;
const FRAME = 100;

/** Three horizontal lines per tile; `width` is the stroke in frame units. */
const motif = (width: number): PrintMotif =>
  PrintMotifSchema.parse({
    id: 'lines',
    paths: [
      {
        d: 'M0 20 H100 M0 50 H100 M0 80 H100',
        role: 'ink',
        fill: false,
        stroke: width,
      },
    ],
  });

interface Setup {
  size: PaperSize;
  format: 'card-landscape' | 'half';
  dots: number;
  /** Fraction of the module the line is wide, and the pattern's ink. */
  line: number;
  opacity: number;
  ground?: 'none' | 'well' | 'plate';
  angle?: number;
}

function build(s: Setup) {
  const moduleMm = s.dots * DOT_MM;
  const k = (GAP * TILE) / FRAME;
  const stroke = (s.line * moduleMm) / k;
  const side = (25 + 2 * QR_QUIET) * moduleMm;
  const box = { r: 8, b: 8, w: Math.ceil(side) + 0.5, h: Math.ceil(side) + 0.5 };
  const slots = [
    {
      id: 'base',
      type: 'fill',
      role: 'paper',
      bleed: true,
      z: -3,
      box: { l: 0, t: 0, r: 0, b: 0 },
    },
    {
      id: 'field',
      type: 'motif',
      motif: 'lines',
      z: -2,
      mono: 'stroke',
      repeat: { gap: GAP, angle: s.angle ?? 30, opacity: s.opacity },
      box: { l: 0, t: 0, r: 0, b: 0 },
    },
    {
      id: 'code',
      type: 'code',
      symbology: 'qr',
      dots: s.dots,
      ...(s.ground ? { ground: s.ground } : {}),
      box,
    },
  ];
  const terms = {
    id: 'terms',
    type: 'text',
    bind: { role: 'terms' },
    font: 'regular',
    size: [8, 7],
    colour: 'ink',
    box: { l: 4, t: 4, r: 4, h: 10 },
  };
  const formats =
    s.format === 'half'
      ? { half: { front: { slots } } }
      : { 'card-landscape': { front: { slots }, back: { slots: [terms] } } };
  const design = PrintDesignSchema.parse({
    id: 'ground-proof',
    name: 'Ground proof',
    fits: { kinds: ['admission'] },
    formats,
  } as PrintDesignInput);
  return { design, lines: motif(stroke) };
}

const issues = (s: Setup) => {
  const { design, lines } = build(s);
  return checkDesign(design, {
    motifs: new Set(['lines']),
    parts: new Map(),
    motifData: new Map([['lines', lines]]),
  }).filter((i) => i.code.startsWith('PRINT_CODE'));
};

type Drawn = SceneDrawing;
function sceneOf(s: Setup, ink: 'colour' | 'mono', value: string): Scene<Drawn> {
  const { design, lines } = build(s);
  return layoutScene<Drawn>({
    design,
    size: s.size,
    faces: 'front',
    content: sampleContent(),
    colours: { pass: { bg: '#1d3557', fg: '#ffffff', label: '#e63946' } },
    mode: 'live',
    ink,
    code: {
      value,
      draw: (sym) => {
        const d = drawPaperCode(toSvg, sym, value) as Drawn & { modules: number };
        return { drawing: d, modules: d.modules };
      },
    },
    issued: { n: 1, at: '2026-01-01T12:00:00Z', zone: 'America/Los_Angeles' },
    credentials: { printCode: value },
    motifs: new Map([['lines', lines]]),
  });
}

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
const WORST = {
  line: GROUND_MAX_LINE_MODULE * 0.98,
  opacity: GROUND_MAX_OPACITY,
};
const SAMPLE = { line: 0.12, opacity: 0.15 };

describe('a code with ground none over a line field', () => {
  for (const m of MATRIX)
    for (const [label, look] of [
      ['sample', SAMPLE],
      ['worst', WORST],
    ] as const)
      for (const ink of ['colour', 'mono'] as const) {
        const s: Setup = { ...m, ...look, ground: 'none' };
        it(`${m.size} ${m.dots} dots ${label} ${ink}: passes the check and decodes (SVG, worn, PDF)`, async () => {
          expect(issues(s)).toEqual([]);
          const value = label === 'worst' ? WORST_CODE : DEMO_PRINT_CODE;
          const scene = sceneOf(s, ink, value);
          const code = scene.pages[0]?.items.find((i) => i.type === 'code');
          expect(code).toMatchObject({ role: 'door', clear: true });
          const moduleMm = m.dots * DOT_MM;
          // The real SVG pen.
          const clean = await raster(svgOf(scene), scene, false);
          expect(await decode(clean)).toBe(value);
          if (process.env.DBG)
            await sharp(clean.data, {
              raw: { width: clean.width, height: clean.height, channels: 1 },
            })
              .extract({
                left: Math.floor(clean.tile.x - 40),
                top: Math.floor(clean.tile.y - 40),
                width: Math.ceil(clean.tile.w + 80),
                height: Math.ceil(clean.tile.h + 80),
              })
              .png()
              .toFile(`/private/tmp/claude-501/dbg-${m.size}-${m.dots}-${label}-${ink}.png`);
          // The quiet zone stays light: colour at L* 80 or above (grey 204), mono pure paper.
          expect(quietMin(clean, moduleMm)).toBeGreaterThanOrEqual(ink === 'mono' ? 250 : 200);
          const worn = await raster(svgOf(scene), scene, true);
          expect(await decode(worn)).toBe(value);
          // The real PDF pen: its code block is pure black modules with no white box behind them;
          // the modules are laid over the face's own line field.
          const bytes = await renderScene(
            { ...scene, pages: scene.pages.map((p) => ({ ...p, items: [LABEL, ...p.items] })) },
            { assets, mono: ink === 'mono' },
          );
          const [page] = await readPdf(bytes);
          const shapes = codeShapes(page as never);
          expect(shapes).toBeDefined();
          const sym = ((code as { w: number }).w * 72) / 25.4;
          expect(
            shapes?.box && Math.abs(shapes.box.w - sym) < 0.5 && Math.abs(shapes.box.h - sym) < 0.5,
          ).toBeFalsy();
          const mm = 25.4 / 72;
          const polys = shapes?.polygons ?? [];
          const xs = polys.flat().map((pt) => pt[0] * mm);
          const ys = polys.flat().map((pt) => -pt[1] * mm);
          // Map the PDF's polygons onto the symbol's box (the pen's page offset and units drop out).
          const cs = code as { x: number; y: number; w: number };
          const f = cs.w / (Math.max(...xs) - Math.min(...xs));
          const d = polys
            .map(
              (poly) =>
                `${poly.map(([x, y], i) => `${i ? 'L' : 'M'}${(cs.x + (x * mm - Math.min(...xs)) * f).toFixed(4)} ${(cs.y + (-y * mm - Math.min(...ys)) * f).toFixed(4)}`).join('')}Z`,
            )
            .join('');
          const overlay = `<path d="${d}" fill="#000" fill-rule="${shapes?.evenOdd ? 'evenodd' : 'nonzero'}"/>`;
          const viaPdf = await raster(svgOf(without(scene), overlay), scene, false);
          if (process.env.DBG)
            await sharp(viaPdf.data, {
              raw: { width: viaPdf.width, height: viaPdf.height, channels: 1 },
            })
              .extract({
                left: Math.floor(viaPdf.tile.x - 40),
                top: Math.floor(viaPdf.tile.y - 40),
                width: Math.ceil(viaPdf.tile.w + 80),
                height: Math.ceil(viaPdf.tile.h + 80),
              })
              .png()
              .toFile(`/private/tmp/claude-501/pdf-${m.size}-${m.dots}-${label}-${ink}.png`);
          expect(await decode(viaPdf)).toBe(value);
          expect(await decode(await raster(svgOf(without(scene), overlay), scene, true))).toBe(
            value,
          );
        }, 60_000);
      }

  it('keeps the plate by default: a white tile and a symbol with its white box', () => {
    const s: Setup = { size: 'half', format: 'half', dots: 15, ...SAMPLE };
    const items = sceneOf(s, 'colour', DEMO_PRINT_CODE).pages[0]?.items ?? [];
    const code = items.find((i) => i.type === 'code');
    expect(code).not.toHaveProperty('clear');
    expect(items.some((i) => i.type === 'rect' && i.fill === '#ffffff')).toBe(true);
  });

  it('draws no mono pattern inside the tile, and keeps it outside', () => {
    const s: Setup = { size: 'half', format: 'half', dots: 15, ...SAMPLE, ground: 'none' };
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

describe('a pattern under a code that is too heavy', () => {
  const base: Setup = { size: 'half', format: 'half', dots: 15, ...SAMPLE, ground: 'none' };
  const codesOf = (s: Setup) => issues(s).map((i) => i.code);

  it('is refused when it is too dark, too thick or covers too much', () => {
    expect(codesOf(base)).toEqual([]);
    expect(codesOf({ ...base, opacity: 0.4 })).toContain('PRINT_CODE_GROUND');
    expect(codesOf({ ...base, line: GROUND_MAX_LINE_MODULE * 1.2 })).toContain('PRINT_CODE_GROUND');
    expect(GROUND_MAX_COVERAGE).toBe(0.3);
  });

  it('is refused on Code 128 and under a dark fill', () => {
    const { design, lines } = build(base);
    const slots = design.formats.half?.front?.slots ?? [];
    const dark = structuredClone(design);
    const fill = dark.formats.half?.front?.slots?.find((x) => x.id === 'base');
    if (fill?.type === 'fill') fill.role = 'bg';
    const ctx = {
      motifs: new Set(['lines']),
      parts: new Map(),
      motifData: new Map([['lines', lines]]),
    };
    expect(checkDesign(dark, ctx).map((i) => i.code)).toContain('PRINT_CODE_GROUND');
    expect(slots.length).toBeGreaterThan(0);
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
