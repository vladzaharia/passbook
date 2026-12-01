import { describe, expect, it, vi } from 'vitest';
import { layoutScene } from '../../../passkit/print/layout.ts';
import type { SceneItem } from '../../../passkit/print/scene.ts';
import { readTextPositions } from './pdf-read-pos.ts';
import { renderScene } from './pdf-scene.ts';
import type { SceneDrawing } from './pdf-scene-code.ts';
import { specDesignOf } from './pdf-spec.ts';
import { specInput } from './pdf-spec-input.ts';
import { opts, paper, pass, sheet } from './prints-scene-fixtures.ts';

vi.mock('../../../generated/print-designs.ts', async (original) => {
  const real = await original<typeof import('../../../generated/print-designs.ts')>();
  const { SIGNATURE } = await import('../../../passkit/print/layout-fixtures.ts');
  const { drawable } = await import('./prints-scene-design.ts');
  return { ...real, PRINT_DESIGNS: [drawable(SIGNATURE)] };
});

/** One cell of the 1/300 in grid, in mm. */
const GRID = 25.4 / 300;

describe('scene to PDF drift', () => {
  it('reads back every text where the scene put it, within the grid', async () => {
    const spec = specDesignOf(paper());
    if (!spec) throw new Error('no design');
    const scene = layoutScene(specInput(pass, sheet('Night Two'), spec, 'Pacific/Auckland'));
    const bytes = await renderScene(scene, { assets: opts.assets });
    const read = await readTextPositions(bytes);
    expect(read).toHaveLength(scene.pages.length);
    let compared = 0;
    scene.pages.forEach((page, index) => {
      const texts = page.items.filter(
        (i): i is Extract<SceneItem<SceneDrawing>, { type: 'text' }> =>
          i.type === 'text' && i.runs.length === 1,
      );
      for (const t of texts) {
        const want = t.runs[0]?.text ?? '';
        const near = (read[index] ?? []).some(
          (r) =>
            r.text === want &&
            Math.abs(r.x - t.x) <= GRID &&
            Math.abs(r.baseline - t.baseline) <= GRID,
        );
        expect(near, `${want} at ${t.x}, ${t.baseline}`).toBe(true);
        compared++;
      }
    });
    expect(compared).toBeGreaterThanOrEqual(2);
  });
});
