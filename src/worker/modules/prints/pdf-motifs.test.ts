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
    const painted = async (design: ReturnType<typeof cardWith>, mode: 'colour' | 'mono') => {
      const scene = layoutScene(
        drawnInput(design, { ink: mode }),
      ) as unknown as Scene<SceneDrawing>;
      const [page] = await readPdf(await renderScene(scene, { assets: env.ASSETS, face: 'front' }));
      return (page?.content.match(/\b(f|S|B|f\*)\b/g) ?? []).length;
    };
    const motif = cardWith([
      { id: 'm', type: 'motif', motif: id, mono: 'stroke', box: { l: 4, t: 4, w: 30, h: 30 } },
    ]);
    const empty = cardWith([]);
    // The design's own ground paints too: the motif must add to it.
    for (const mode of ['colour', 'mono'] as const)
      expect(await painted(motif, mode)).toBeGreaterThan(await painted(empty, mode));
  });
});
