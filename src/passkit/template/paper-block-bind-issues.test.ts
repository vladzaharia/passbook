import { describe, expect, it } from 'vitest';
import { Block } from '../print/blocks/schema.ts';
import { EXTRAS } from '../print/layout-fixtures.ts';
import { blockIssues } from './paper-block-issues.ts';
import type { PaperExtras } from './paper-extras.ts';

function run(block: unknown, o: { known?: string[]; printed?: number }) {
  const got: string[] = [];
  blockIssues(
    {
      size: 'cr80',
      extras: {
        blocks: { regions: { details: { blocks: [Block.parse(block)] } } },
      } as unknown as PaperExtras,
      error: (code, _m, path) => got.push(`${code}:${path}`),
      warn: () => undefined,
      fieldCarries: () => undefined,
      knownFields: o.known ? new Set(o.known) : undefined,
      printedFields: o.printed,
    },
    EXTRAS,
  );
  return got.filter((g) => g.startsWith('PAPER_BLOCK_BIND'));
}
const at = 'PAPER_BLOCK_BIND:paper.blocks.regions.details.blocks.0';

describe('blocks that reference nothing', () => {
  it('names a fields key the template does not define', () => {
    const note = { id: 'n', kind: 'note', text: '{{fields.gate}}' };
    expect(run(note, { known: ['level'] })).toEqual([at]);
    expect(run(note, { known: ['gate'] })).toEqual([]);
    expect(run(note, {})).toEqual([]);
  });
  it('names a role the pass has no field for', () => {
    const list = { id: 'l', kind: 'list', role: 'sessions' };
    expect(run(list, { known: ['level'] })).toEqual([at]);
    expect(run(list, { known: ['sessions'] })).toEqual([]);
    expect(run({ id: 'l', kind: 'list', role: 'bring' }, { known: ['level'] })).toEqual([]);
  });
  it('names columns from fields when no fields are printed', () => {
    const cols = { id: 'c', kind: 'columns', source: 'fields' };
    expect(run(cols, { printed: 0 })).toEqual([at]);
    expect(run(cols, { printed: 2 })).toEqual([]);
  });
});
