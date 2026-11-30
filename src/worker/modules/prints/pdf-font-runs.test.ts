import { env } from 'cloudflare:test';
import { PDFDocument } from 'pdf-lib';
import { describe, expect, it } from 'vitest';
import { type FontKey, fontRuns } from '../../../passkit/print/measure.ts';
import { drawable, embedFonts, runs } from './pdf-fonts.ts';

describe('font runs', () => {
  it('split text into Rubik and Noto the way the PDF pen does', async () => {
    const fonts = await embedFonts(await PDFDocument.create(), env.ASSETS, true);
    const samples = [
      'Hello world',
      'Xin chào thế giới',
      'Καλημέρα κόσμε ok',
      'abc ế def ghi',
      'ế ế',
      '',
    ];
    for (const key of ['regular', 'bold', 'mono'] as FontKey[]) {
      const face = fonts[key];
      for (const s of samples) {
        const text = drawable(face, s, { lossy: false });
        const pen = runs(face, text).flatMap((r) =>
          [...r.text].map((c) => `${r.font === face.font ? 'base' : 'alt'}:${c}`),
        );
        const engine = fontRuns(key, s).runs.flatMap((r) =>
          [...r.text].map((c) => `${r.face.startsWith('NotoSans') ? 'alt' : 'base'}:${c}`),
        );
        expect(engine).toEqual(pen);
      }
    }
  });
});
