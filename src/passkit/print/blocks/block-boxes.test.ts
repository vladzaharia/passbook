import { describe, expect, it } from 'vitest';
import { layoutFaces, layoutScene } from '../layout.ts';
import { EXTRAS, inputFor } from '../layout-fixtures.ts';
import { Block } from './schema.ts';

const note = (id: string, text: string): Block =>
  Block.parse({ id, kind: 'note', text, size: 's', emphasis: 'plain', align: 'left', lines: 4 });

describe('block boxes', () => {
  const input = inputFor(EXTRAS, 'cr80', {
    blocks: { details: [note('a', 'One'), note('b', 'Two')] },
  });

  it('names each drawn block with a box inside its page', () => {
    const { faces } = layoutFaces(input);
    const boxes = faces.flatMap((f) => f.blocks.map((b) => ({ ...b, page: f.page })));
    expect(boxes.map((b) => b.id)).toEqual(expect.arrayContaining(['a', 'b']));
    for (const b of boxes) {
      expect(b.rect.w).toBeGreaterThan(0);
      expect(b.rect.x + b.rect.w).toBeLessThanOrEqual(b.page.wMm + 0.01);
      expect(b.rect.y + b.rect.h).toBeLessThanOrEqual(b.page.hMm + 0.01);
    }
  });

  it('turns the boxes of a turned sheet with the sheet', () => {
    const { faces } = layoutFaces(
      inputFor(EXTRAS, 'ledger', { blocks: { details: [note('a', 'One')] } }),
    );
    for (const f of faces)
      for (const b of f.blocks) {
        expect(b.rect.x + b.rect.w).toBeLessThanOrEqual(f.page.wMm + 0.01);
        expect(b.rect.y + b.rect.h).toBeLessThanOrEqual(f.page.hMm + 0.01);
      }
  });

  it('leaves the scene as it was drawn', () => {
    expect(JSON.stringify(layoutScene(input))).toBe(
      JSON.stringify(layoutScene(inputFor(EXTRAS, 'cr80', { blocks: input.blocks ?? {} }))),
    );
  });
});
