import { describe, expect, it, vi } from 'vitest';
import { layoutScene } from '../layout.ts';
import { inputFor, REGIONS } from '../layout-fixtures.ts';
import { B, EMPTY, list, note, terms } from './fit-fixtures.ts';
import type { Block } from './schema.ts';

const calls = { n: 0, measure: 0 };
vi.mock('../measure.ts', async (original) => {
  const m = await original<typeof import('../measure.ts')>();
  const count =
    <A extends unknown[], R>(f: (...a: A) => R) =>
    (...a: A): R => {
      calls.measure++;
      return f(...a);
    };
  return {
    ...m,
    fontRuns: count(m.fontRuns),
    textWidth: count(m.textWidth),
    wrapText: count(m.wrapText),
    ellipsize: count(m.ellipsize),
    fitText: count(m.fitText),
  };
});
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

function layoutCalls(blocks: Record<string, Block[]>): { layouts: number; measures: number } {
  calls.n = 0;
  calls.measure = 0;
  layoutScene(inputFor(REGIONS, 'letter', { blocks: { ...EMPTY, ...blocks } }));
  return { layouts: calls.n, measures: calls.measure };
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

/** Calls into measure.ts from layout: 6,000 to 11,000 for these inputs; each is a plain-text sum, about 10 ms CPU per thousand. */
const MEASURES = 15000;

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
    const { layouts, measures } = layoutCalls(blocks);
    expect(layouts).toBeGreaterThan(0);
    expect(layouts).toBeLessThan(BUDGET);
    expect(measures).toBeLessThan(MEASURES);
  });
});
