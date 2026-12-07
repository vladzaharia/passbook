import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { beforeAll, describe, expect, it } from 'vitest';
import { prepareZXingModule, readBarcodes } from 'zxing-wasm/reader';
import type { KitSize } from '../../shared/contracts/scan-practice.ts';
import {
  type CodeShapes,
  codeShapes,
  rasterize,
  readPdf,
} from '../../worker/modules/prints/pdf-read.ts';
import type { RenderOptions } from '../../worker/modules/prints/pdf-render.ts';
import { renderPracticePack } from '../../worker/modules/prints/staff-kit-practice.ts';
import { MEET_COPY } from '../../worker/modules/prints/staff-kit-practice-copy-meet.ts';
import { practiceInput } from '../../worker/modules/prints/staff-kit-practice-fixtures.ts';

const require = createRequire(import.meta.url);
// Noto under public/fonts/pdf is gitignored (npm run gen copies it); CI's test jobs read the source.
const publicFile = (path: string) =>
  /^\/fonts\/pdf\/NotoSans-/.test(path)
    ? join(import.meta.dirname, '../../../assets/fonts/noto', path.slice('/fonts/pdf/'.length))
    : join(import.meta.dirname, '../../../public', path);
const assets = {
  fetch: async (req: Request) => new Response(readFileSync(publicFile(new URL(req.url).pathname))),
} as RenderOptions['assets'];

/**
 * What a door phone decodes when held about 6 in over a code: the scanner's aim box, 4 in across a
 * portrait 3:4 frame (4 x 5.33 in), at 1080 px across.
 */
const FRAME = { w: 4 * 72, h: (16 / 3) * 72 };
const SCALE = 1080 / FRAME.w;

/** Every code on the page in a window of FRAME centred on (cx, cy), filled even-odd row by row. */
function frame(codes: CodeShapes[], cx: number, cy: number) {
  const width = Math.round(FRAME.w * SCALE);
  const height = Math.round(FRAME.h * SCALE);
  const [x0, top] = [cx - FRAME.w / 2, cy + FRAME.h / 2];
  const data = new Uint8ClampedArray(new ArrayBuffer(width * height * 4)).fill(255);
  for (let row = 0; row < height; row++) {
    const y = top - (row + 0.5) / SCALE;
    for (const c of codes) {
      const cuts: number[] = [];
      for (const poly of c.polygons)
        for (let i = 0; i < poly.length; i++) {
          const [ax, ay] = poly[i] as [number, number];
          const [bx, by] = poly[(i + 1) % poly.length] as [number, number];
          if (ay > y !== by > y) cuts.push(ax + ((y - ay) / (by - ay)) * (bx - ax));
        }
      cuts.sort((a, b) => a - b);
      for (let k = 0; k + 1 < cuts.length; k += 2) {
        const from = Math.max(0, Math.round(((cuts[k] as number) - x0) * SCALE));
        const to = Math.min(width, Math.round(((cuts[k + 1] as number) - x0) * SCALE));
        for (let col = from; col < to; col++)
          data.fill(0, (row * width + col) * 4, (row * width + col) * 4 + 3);
      }
    }
  }
  return { data, width, height, colorSpace: 'srgb' as const };
}

const centre = (c: CodeShapes) => {
  const xs = c.polygons.flat().map((p) => p[0]);
  const ys = c.polygons.flat().map((p) => p[1]);
  return [
    (Math.min(...xs) + Math.max(...xs)) / 2,
    (Math.min(...ys) + Math.max(...ys)) / 2,
  ] as const;
};

const read = async (image: Parameters<typeof readBarcodes>[0]) =>
  (await readBarcodes(image, { formats: ['QRCode'], tryHarder: true, maxNumberOfSymbols: 4 })).map(
    (h) => h.text,
  );

beforeAll(async () => {
  await prepareZXingModule({
    overrides: {
      wasmBinary: readFileSync(require.resolve('zxing-wasm/reader/zxing_reader.wasm'))
        .buffer as ArrayBuffer,
    },
    fireImmediately: true,
  });
});

describe('a phone framing one practice code, Meet the door pages included', () => {
  it.each([
    ['typical', 'letter', 'standard'],
    ['min', 'letter', 'standard'],
    ['max', 'letter', 'standard'],
    ['typical', 'letter', 'large'],
    ['typical', 'tabloid', 'standard'],
  ] as const)(
    'reads only that code: %s %s %s',
    async (load, paper, size: KitSize) => {
      const base = practiceInput(load, paper);
      const input = { ...base, door: { ...base.door, meta: { ...base.door.meta, size } } };
      let framed = 0;
      let meet = 0;
      const meetLine = MEET_COPY.part.meet.toLowerCase();
      for (const page of await readPdf(
        await renderPracticePack(assets, input, { greyscale: false }),
      )) {
        const codes: CodeShapes[] = [];
        for (let n = 0; ; n++) {
          const c = codeShapes(page as never, n);
          if (!c) break;
          codes.push(c);
        }
        for (const c of codes) {
          const own = await read({
            ...rasterize(c as never, 300 / 72, 18),
            colorSpace: 'srgb' as const,
          });
          const [cx, cy] = centre(c);
          expect(await read(frame(codes, cx, cy))).toEqual(own);
          framed++;
          if (page.lines.some((l) => l.toLowerCase() === meetLine)) meet++;
        }
      }
      expect(framed).toBeGreaterThan(10);
      // Meet the door pages (forms, pairs) hold codes too, and they get no exemption.
      expect(meet).toBeGreaterThan(0);
    },
    120_000,
  );
});
