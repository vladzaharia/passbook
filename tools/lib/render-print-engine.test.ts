import { describe, expect, it } from 'vitest';
import { DOT_MM } from '../../src/passkit/print/check-types.ts';
import { SAMPLE_CODE } from '../../src/passkit/print/sample-content.ts';
import { drawPaperCode } from '../../src/shared/paper-drawing.ts';
import { toSvg } from '../../src/shared/pass-view/barcode-svg.ts';
import type { Combo } from './render-print-design.ts';
import { designFaces, findDesign, measure, pageSvg, sceneFor } from './render-print-engine.ts';

const design = findDesign('swiss');
const back: Combo = {
  size: 'cr80',
  face: 'back',
  content: 'sample',
  ink: 'colour',
  run: 'both',
  name: 'cr80-back',
};
const pageOf = (scene: ReturnType<typeof sceneFor>) =>
  scene.pages.findIndex((p) => p.face === 'back');

describe('code drawing', () => {
  it('draws the symbol alone: 25 modules across the box, measured at the declared dots', () => {
    expect(designFaces(design).some((f) => f.face === 'back')).toBe(true);
    const scene = sceneFor(design, back, undefined);
    const page = pageOf(scene);
    const svg = pageSvg(scene, page, 'x', '');
    expect(svg).toContain('viewBox="0 0 100 100"');
    expect(svg).not.toContain('viewBox="-16 -16 132 132"');
    const r = measure(scene, page, 'cr80-back');
    const code = scene.pages[page]?.items.find((i) => i.type === 'code' && i.role === 'door');
    if (code?.type !== 'code') throw new Error('no door code');
    expect(code.w / code.module).toBeCloseTo(25, 6);
    expect(r.dots).toBeCloseTo(code.module / DOT_MM, 2);
    expect(r.clipped).toEqual([]);
    expect(r.quiet).toBeCloseTo(4, 2);
  });

  it('flags a face whose drawing still holds the quiet zone', () => {
    const scene = sceneFor(design, back, undefined);
    const page = pageOf(scene);
    const whole = drawPaperCode(toSvg, 'qr', SAMPLE_CODE);
    for (const i of scene.pages[page]?.items ?? []) {
      if (i.type === 'code') (i as { drawing: unknown }).drawing = whole;
    }
    const r = measure(scene, page, 'cr80-back');
    expect(r.dots).toBeLessThan(11);
    expect(r.clipped.join()).toContain('code drawn at');
  });
});
