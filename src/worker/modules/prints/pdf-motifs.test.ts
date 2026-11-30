import { env } from 'cloudflare:test';
import { describe, expect, it } from 'vitest';
import { layoutScene } from '../../../passkit/print/layout.ts';
import { cardWith, drawnInput, MOTIFS } from '../../../passkit/print/layout-drawn-fixtures.ts';
import type { Scene } from '../../../passkit/print/scene.ts';
import { readPdf } from './pdf-read.ts';
import { renderScene } from './pdf-scene.ts';
import type { SceneDrawing } from './pdf-scene-code.ts';

describe('the PDF pen draws every motif', () => {
  it.each([...MOTIFS.keys()])('%s, in colour and in mono outlines', async (id) => {
    const design = cardWith([
      { id: 'm', type: 'motif', motif: id, mono: 'stroke', box: { l: 4, t: 4, w: 30, h: 30 } },
    ]);
    for (const mode of ['colour', 'mono'] as const) {
      const scene = layoutScene(drawnInput(design, { mode })) as unknown as Scene<SceneDrawing>;
      const pdf = await renderScene(scene, { assets: env.ASSETS, face: 'front' });
      const [page] = await readPdf(pdf);
      expect(page?.content).toMatch(/\b(f|S|B|f\*)\b/);
    }
  });
});
