import { describe, expect, it } from 'vitest';
import { PrintDesignSchema } from '../print/schema.ts';
import { slotsOf } from './paper-design-issues.ts';

const box = { l: 4, t: 4, w: 40, h: 8 };
const text = {
  id: 'band',
  type: 'text',
  bind: { role: 'type' },
  font: 'bold',
  size: [13, 8],
  colour: 'fg',
  box,
};
const fill = { id: 'band', type: 'fill', role: 'bg', box };
const design = (front: object[], back: object[]) =>
  PrintDesignSchema.parse({
    id: 'x',
    name: 'x',
    fits: { kinds: ['admission'] },
    formats: { 'card-landscape': { front: { slots: front }, back: { slots: back } } },
  });

describe('slotsOf', () => {
  it('keeps content when another face draws the same id as decor, in either order', () => {
    expect(slotsOf(design([text], [fill])).get('band')).toBe('text');
    expect(slotsOf(design([fill], [text])).get('band')).toBe('text');
  });

  it('reports decor when no face draws the id as content', () => {
    expect(slotsOf(design([fill], [fill])).get('band')).toBe('fill');
  });
});
