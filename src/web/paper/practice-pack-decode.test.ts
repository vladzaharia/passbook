import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { beforeAll, describe, expect, it } from 'vitest';
import { prepareZXingModule, readBarcodes } from 'zxing-wasm/reader';
import { codeShapes, rasterize, readPdf } from '../../worker/modules/prints/pdf-read.ts';
import type { RenderOptions } from '../../worker/modules/prints/pdf-render.ts';
import { renderPracticePack } from '../../worker/modules/prints/staff-kit-practice.ts';
import { practiceInput } from '../../worker/modules/prints/staff-kit-practice-fixtures.ts';
import { DAMAGED } from '../../worker/modules/prints/staff-kit-practice-rounds.ts';

const require = createRequire(import.meta.url);
// Noto under public/fonts/pdf is gitignored (npm run gen copies it); CI's test jobs read the source.
const publicFile = (path: string) =>
  /^\/fonts\/pdf\/NotoSans-/.test(path)
    ? join(import.meta.dirname, '../../../assets/fonts/noto', path.slice('/fonts/pdf/'.length))
    : join(import.meta.dirname, '../../../public', path);
const assets = {
  fetch: async (req: Request) => new Response(readFileSync(publicFile(new URL(req.url).pathname))),
} as RenderOptions['assets'];

beforeAll(async () => {
  await prepareZXingModule({
    overrides: {
      wasmBinary: readFileSync(require.resolve('zxing-wasm/reader/zxing_reader.wasm'))
        .buffer as ArrayBuffer,
    },
    fireImmediately: true,
  });
});

describe('the codes in a Practice pack', () => {
  it.each(['letter', 'tabloid'] as const)('decode to practice codes on %s', async (paper) => {
    const input = practiceInput('typical', paper);
    const known = new Set([
      ...Object.values(input.codes.byPersona),
      ...Object.values(input.codes.byTemplate),
      input.codes.notFound,
    ]);
    const damaged = input.codes.byPersona[DAMAGED];
    let decoded = 0;
    let unread = 0;
    const bytes = await renderPracticePack(assets, input, { greyscale: false });
    for (const page of await readPdf(bytes)) {
      for (let n = 0; ; n++) {
        const shapes = codeShapes(page as never, n);
        if (!shapes) break;
        const { width, height, data } = rasterize(shapes as never, 300 / 72, 18);
        const [hit] = await readBarcodes(
          { data, width, height, colorSpace: 'srgb' as const },
          { formats: ['QRCode'], tryHarder: true },
        );
        if (!hit) {
          unread++;
          continue;
        }
        expect(known.has(hit.text) && hit.text !== damaged).toBe(true);
        decoded++;
      }
    }
    expect(decoded).toBeGreaterThan(10);
    // Only the "won't scan" code is printed unreadable, once.
    expect(unread).toBe(1);
  });
});
