import { env } from 'cloudflare:test';
import { describe, expect, it } from 'vitest';
import { composeSheet } from '../../../passkit/print/compose.ts';
import { layoutScene } from '../../../passkit/print/layout.ts';
import { EXTRAS, inputFor } from '../../../passkit/print/layout-fixtures.ts';
import type { Scene } from '../../../passkit/print/scene.ts';
import { drawPaperCode } from '../../../shared/paper-drawing.ts';
import { toSvg } from '../../../shared/pass-view/barcode-svg.ts';
import { readPdf } from './pdf-read.ts';
import { renderScene } from './pdf-scene.ts';
import type { SceneDrawing } from './pdf-scene-code.ts';

const MM = 72 / 25.4;

describe('a composed Test sheet through the PDF pen', () => {
  it('draws the watermark, the buddy and the cut marks on one A4 page', async () => {
    const { second: _second, ...base } = inputFor(EXTRAS, 'cr80', { mode: 'test', faces: 'both' });
    const draw = (symbology: 'qr' | 'code128') => ({
      drawing: drawPaperCode(toSvg, symbology, base.code.value) as SceneDrawing,
      modules: symbology === 'qr' ? 25 : 332,
    });
    const faces = layoutScene({ ...base, code: { ...base.code, draw } });
    const sheet = composeSheet({
      size: 'cr80',
      sheet: 'a4',
      faces: faces.pages,
      carrier: { brand: 'Harbour Lights', meta: 'Print 2' },
      credentials: base.credentials,
    });
    const scene: Scene<SceneDrawing> = { pages: [sheet], lossy: false };
    const pages = await readPdf(await renderScene(scene, { assets: env.ASSETS }));
    expect(pages).toHaveLength(1);
    const [page] = pages;
    expect(page?.size.w).toBeCloseTo(210 * MM, 1);
    expect(page?.size.h).toBeCloseTo(297 * MM, 1);
    // Outline text mode, once per watermark line on each of the two faces.
    expect(page?.content.match(/\b1 Tr\b/g)).toHaveLength(6);
    expect(page?.lines.filter((l) => l === 'TEST · NOT VALID')).toHaveLength(6);
    // The buddy's curves and the dashed fold and stitch lines reach the page.
    expect(page?.content.match(/ c\n/g)?.length ?? 0).toBeGreaterThan(20);
    expect(page?.content).toMatch(/\[[\d. ]+\] 0 d/);
    expect(page?.lines).toContain('Harbour Lights');
  });
});
