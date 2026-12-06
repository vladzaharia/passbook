import { env } from 'cloudflare:test';
import { describe, expect, it } from 'vitest';
import type { Scene } from '../../../passkit/print/scene.ts';
import { drawPaperCode, symbolOnly } from '../../../shared/paper-drawing.ts';
import { toSvg } from '../../../shared/pass-view/barcode-svg.ts';
import { codeShapes, readPdf } from './pdf-read.ts';
import { renderScene } from './pdf-scene.ts';
import { GRID_MM, type SceneDrawing } from './pdf-scene-code.ts';

const MM = 25.4 / 72;
const TEXT = 'PASSBOOK-DOOR-1';

function symbol(kind: 'qr' | 'code128') {
  const d = drawPaperCode(toSvg, kind, TEXT);
  if (!d) throw new Error('not drawable');
  const { drawing, modules } = symbolOnly(d);
  return { drawing: drawing as SceneDrawing, modules };
}

/** The code's drawn extent in mm, and the white tile behind it. */
async function drawn(kind: 'qr' | 'code128', dots: number) {
  const { drawing, modules } = symbol(kind);
  const module = dots * GRID_MM;
  const quiet = (kind === 'qr' ? 4 : 10) * module;
  const [x, y] = [20, 10];
  const w = modules * module;
  const h = kind === 'qr' ? w : 12;
  const scene: Scene<SceneDrawing> = {
    lossy: false,
    pages: [
      {
        wMm: 85.6,
        hMm: 54,
        face: 'front',
        items: [
          {
            type: 'text',
            x: 1,
            baseline: 3,
            width: 1,
            size: 2,
            color: '#000000',
            letterSpacing: 0,
            runs: [{ text: 'x', face: 'Rubik-Regular' }],
          },
          { type: 'code', role: 'door', drawing, x, y, w, h, module },
        ],
      },
    ],
  };
  const [page] = await readPdf(await renderScene(scene, { assets: env.ASSETS }));
  const shapes = codeShapes(page as never);
  const pts = (shapes?.polygons ?? []).flat();
  const xs = pts.map((p) => p[0] * MM);
  const ys = pts.map((p) => p[1] * MM);
  return {
    modules,
    module,
    want: { w, h },
    box: shapes?.box,
    got: { w: Math.max(...xs) - Math.min(...xs), h: Math.max(...ys) - Math.min(...ys) },
    quiet,
  };
}

describe('a scene PDF draws a code at its module size', () => {
  it('a QR spans modules x module and stays inside its white box', async () => {
    const r = await drawn('qr', 5);
    expect(r.modules).toBeGreaterThan(20);
    expect(r.got.w).toBeCloseTo(r.want.w, 1);
    expect(r.got.h).toBeCloseTo(r.want.h, 1);
    expect(r.box?.w ?? 0).toBeGreaterThanOrEqual(r.want.w / MM - 0.01);
  });

  it('a Code 128 spans modules x module wide', async () => {
    const r = await drawn('code128', 3);
    expect(r.got.w).toBeCloseTo(r.want.w, 1);
    expect(r.got.h).toBeCloseTo(r.want.h, 1);
  });
});
