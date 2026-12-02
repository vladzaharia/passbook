import { describe, expect, it, vi } from 'vitest';
import { layoutScene } from '../layout.ts';
import { inputFor, REGIONS } from '../layout-fixtures.ts';
import { B, EMPTY, list, note, terms } from './fit-fixtures.ts';
import type { Block } from './schema.ts';

const calls = { n: 0 };
vi.mock('./layout.ts', async (original) => {
  const m = await original<typeof import('./layout.ts')>();
  return {
    ...m,
    layoutBlock: (...a: Parameters<typeof m.layoutBlock>) => {
      calls.n++;
      return m.layoutBlock(...a);
    },
  };
});

const pairs = Array.from({ length: 8 }, (_, i) => ({
  label: `Label ${i}`,
  text: `value ${i} ${'x'.repeat(120)}`,
}));
const columns = (id: string): Block => B({ id, kind: 'columns', pairs });
const many = (n: number, make: (id: string) => Block, prefix = 'b') =>
  Array.from({ length: n }, (_, i) => make(`${prefix}${i}`));

function layoutCalls(blocks: Record<string, Block[]>): number {
  calls.n = 0;
  layoutScene(inputFor(REGIONS, 'letter', { blocks: { ...EMPTY, ...blocks } }));
  return calls.n;
}

/**
 * Per region a fit places its blocks 3 times for the shrink levels, twice per eviction while it
 * looks for the floor, and about 6 times per cuttable block to halve its cut count: for 24 blocks
 * at most 24 x (3 + 48 + 6 x 24), some 4,700 layouts with no memory of earlier ones, and the old
 * one-by-one cuts took tens of thousands. Remembered layouts leave about 160 for these inputs, so
 * 2,000 is generous headroom and still fails on a return to stepping. Layout calls are counted,
 * not time, so a slow machine cannot fail it.
 */
const BUDGET = 2000;

describe('fitter budget', () => {
  it.each([
    ['8 columns blocks', { details: many(8, columns) }],
    ['8 lists of 12 rows', { details: many(8, (id) => list(id, 12, { columns: 2 })) }],
    [
      '24 columns blocks over 3 regions',
      {
        details: many(8, columns, 'd'),
        info: many(8, columns, 'i'),
        foot: many(8, columns, 'f'),
      },
    ],
    [
      'a mixed 24-block page',
      {
        details: [
          ...many(3, columns, 'dc'),
          ...many(3, (id) => list(id, 12, { columns: 2 }), 'dl'),
          note('dn'),
        ],
        info: [
          ...many(3, (id) => list(id, 12, { columns: 2 }), 'il'),
          ...many(3, columns, 'ic'),
          terms('it'),
        ],
        foot: [...many(3, columns, 'fc'), ...many(3, (id) => note(id), 'fn'), terms('ft')],
      },
    ],
  ])('%s: layout calls stay under the budget', (_name, blocks) => {
    const n = layoutCalls(blocks);
    expect(n).toBeGreaterThan(0);
    expect(n).toBeLessThan(BUDGET);
  });
});
