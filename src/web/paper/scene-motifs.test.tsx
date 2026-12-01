import { render } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { layoutScene } from '../../passkit/print/layout.ts';
import { cardWith, drawnInput, MOTIFS } from '../../passkit/print/layout-drawn-fixtures.ts';
import type { Scene } from '../../passkit/print/scene.ts';
import type { PaperDrawing } from './drawing.ts';
import { SceneSvg } from './scene-svg.tsx';

describe('the SVG pen draws every motif', () => {
  it.each([...MOTIFS.keys()])('%s, in colour and in mono outlines', (id) => {
    const design = cardWith([
      { id: 'm', type: 'motif', motif: id, mono: 'stroke', box: { l: 4, t: 4, w: 30, h: 30 } },
    ]);
    for (const mode of ['colour', 'mono'] as const) {
      const scene = layoutScene(
        drawnInput(design, { ink: mode }),
      ) as unknown as Scene<PaperDrawing>;
      const { container } = render(<SceneSvg scene={scene} images={{}} label="Print" />);
      const paths = [...container.querySelectorAll('svg path')].filter((p) => p.getAttribute('d'));
      expect(paths.length).toBeGreaterThanOrEqual(MOTIFS.get(id)?.paths.length ?? 99);
    }
  });
});
