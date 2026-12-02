import { describe, expect, it } from 'vitest';
import { Block } from '../print/blocks/schema.ts';
import { REGIONS } from '../print/layout-fixtures.ts';
import { blockIssues } from './paper-block-issues.ts';
import type { PaperExtras } from './paper-extras.ts';

function run(blocks: unknown[], region = 'details') {
  const got: string[] = [];
  const report = (kind: string) => (code: string, _m: string, path: string) =>
    got.push(`${kind}:${code}:${path}`);
  blockIssues(
    {
      size: 'letter',
      extras: {
        blocks: { regions: { [region]: { blocks: blocks.map((b) => Block.parse(b)) } } },
      } as unknown as PaperExtras,
      error: report('error'),
      warn: report('warn'),
      fieldCarries: () => undefined,
    },
    REGIONS,
  );
  return got;
}
const note = (id: string, text: string) => ({ id, kind: 'note', text });

describe('save-time fit proof', () => {
  it('reports nothing for short blocks', () => {
    expect(run([note('a', 'Gate 4')]).filter((g) => g.includes('FIT'))).toEqual([]);
  });
  it('warns when long data cannot fit the region', () => {
    const blocks = Array.from({ length: 8 }, (_, i) => ({
      id: `t${i}`,
      kind: 'terms',
    }));
    const got = run(blocks, 'foot');
    expect(got.some((g) => g.startsWith('warn:PAPER_BLOCK_FIT:paper.blocks.regions.foot'))).toBe(
      true,
    );
  });
  it('is deterministic', () => {
    const blocks = Array.from({ length: 8 }, (_, i) =>
      note(`n${i}`, '{{fields.about}} '.repeat(6)),
    );
    expect(run(blocks)).toEqual(run(blocks));
  });
  it('does not lay out a list another check refused', () => {
    const got = run([note('a', 'x'), { id: 'q', kind: 'code', link: { field: 'ticket' } }]);
    expect(got.some((g) => g.includes('PAPER_BLOCK_FIT'))).toBe(false);
  });
});
