import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { beforeAll, describe, expect, it } from 'vitest';
import { prepareZXingModule, readBarcodes } from 'zxing-wasm/reader';
import type { Scene } from '../../passkit/print/scene.ts';
import { toSvg } from '../../shared/pass-view/barcode-svg.ts';
import { codeShapes, rasterize, readPdf } from '../../worker/modules/prints/pdf-read.ts';
import { renderScene } from '../../worker/modules/prints/pdf-scene.ts';
import { GRID_MM, type SceneDrawing } from '../../worker/modules/prints/pdf-scene-code.ts';
import { drawPaperCode, symbolOnly } from './drawing.ts';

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

const TEXT = 'PASSBOOK-DOOR-1';

describe('the code in a scene PDF', () => {
  it.each([
    ['qr', 'QRCode', 5],
    ['code128', 'Code128', 3],
  ] as const)('%s decodes at 300 dpi', async (kind, format, dots) => {
    const d = drawPaperCode(toSvg, kind, TEXT);
    if (!d) throw new Error('not drawable');
    const { drawing, modules } = symbolOnly(d);
    const module = dots * GRID_MM;
    const w = modules * module;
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
            {
              type: 'code',
              role: 'door',
              drawing: drawing as SceneDrawing,
              x: 10,
              y: 10,
              w,
              h: kind === 'qr' ? w : 12,
              module,
            },
          ],
        },
      ],
    };
    const [page] = await readPdf(await renderScene(scene, { assets }));
    const shapes = codeShapes(page as never);
    expect(shapes).toBeDefined();
    const { width, height, data } = rasterize(shapes as never, 300 / 72, 18);
    const [hit] = await readBarcodes(
      { data, width, height, colorSpace: 'srgb' as const },
      { formats: [format], tryHarder: true },
    );
    expect(hit?.text).toBe(TEXT);
  });
});
