import { describe, expect, it } from 'vitest';
import { cardWith } from '@/passkit/print/layout-drawn-fixtures.ts';
import { SAMPLE_CODE } from '@/passkit/print/sample-content.ts';
import type { SceneCode } from '@/passkit/print/scene.ts';
import { PrintDesignSchema } from '@/passkit/print/schema.ts';
import { toSvg } from '@/shared/pass-view/barcode-svg.ts';
import { drawPaperCode } from '../../../paper/drawing.ts';
import type { SceneCodeDrawing } from '../../../paper/scene-svg.tsx';
import { layoutPrint } from './print-layout.ts';
import type { PrintLook } from './print-look.ts';

const look: PrintLook = {
  faces: 'both',
  options: {},
  colours: { pass: { bg: '#111111', fg: '#ffffff', label: '#ff0000' } },
  ink: 'colour',
  logo: 'show',
  edits: new Map(),
  fields: {},
};

describe('layoutPrint', () => {
  it.each([false, true])('draws the code as the symbol alone (worst %s)', (worst) => {
    const design = cardWith(
      [],
      [
        {
          id: 'bc',
          type: 'code',
          symbology: 'qr',
          box: { l: 4, t: 4, w: 40, h: 40 },
        },
      ],
    );
    const out = layoutPrint({ designId: design.id, size: 'cr80', look, design }, worst);
    if (!out || out instanceof Error) throw out ?? new Error('no design');
    const drawn = drawPaperCode(toSvg, 'qr', SAMPLE_CODE);
    if (!drawn) throw new Error('not drawable');
    const codes = out.faces
      .flatMap((f) => f.page.items)
      .filter((i): i is SceneCode<SceneCodeDrawing> => i.type === 'code');
    expect(codes.length).toBeGreaterThan(0);
    for (const c of codes) {
      const w = Number(c.drawing.viewBox.split(' ')[2]);
      // Symbol only: the viewBox spans the modules, with no quiet-zone margin.
      expect(w).toBe(drawn.symbol);
      expect(w).toBeLessThan(drawn.whole);
    }
  });

  it('shows a sheet the paper wording, not the card wording', () => {
    const slots = [
      {
        id: 'terms',
        type: 'text',
        bind: { role: 'terms' },
        font: 'regular',
        size: [8, 7],
        colour: 'fg',
        box: { l: 5, t: 5, w: 80, h: 30 },
      },
    ];
    const design = PrintDesignSchema.parse({
      id: 'terms-sheet',
      name: 'Terms',
      fits: { kinds: ['admission'] },
      formats: { half: { front: { slots } } },
    });
    const out = layoutPrint({ designId: design.id, size: 'half-letter', look, design }, false);
    if (!out || out instanceof Error) throw out ?? new Error('no design');
    expect(JSON.stringify(out)).not.toMatch(/card/i);
  });
});
