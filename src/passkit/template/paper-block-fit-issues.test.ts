import { describe, expect, it, vi } from 'vitest';
import { B, withBoxes } from '../print/blocks/fit-fixtures.ts';
import { Block } from '../print/blocks/schema.ts';
import type { worstCase } from '../print/blocks/worst-case.ts';
import { REGIONS } from '../print/layout-fixtures.ts';
import { blockIssues } from './paper-block-issues.ts';
import type { PaperExtras } from './paper-extras.ts';

const calls: Parameters<typeof worstCase>[] = [];
vi.mock('../print/blocks/worst-case.ts', async (original) => {
  const m = await original<typeof import('../print/blocks/worst-case.ts')>();
  return {
    ...m,
    worstCase: (...a: Parameters<typeof m.worstCase>) => {
      calls.push(a);
      return m.worstCase(...a);
    },
  };
});

function run(
  blocks: unknown[],
  region = 'details',
  over: {
    design?: typeof REGIONS;
    size?: 'letter' | 'cr80p';
    extras?: object;
    text?: string[];
  } = {},
) {
  const got: string[] = [];
  const report = (kind: string) => (code: string, m: string, path: string) => {
    got.push(`${kind}:${code}:${path}`);
    over.text?.push(m);
  };
  blockIssues(
    {
      size: over.size ?? 'letter',
      extras: {
        ...over.extras,
        blocks: { regions: { [region]: { blocks: blocks.map((b) => Block.parse(b)) } } },
      } as unknown as PaperExtras,
      error: report('error'),
      warn: report('warn'),
      fieldCarries: () => undefined,
    },
    over.design ?? REGIONS,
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
  it('errors, naming the block and the size, for a kept block that is not drawn', () => {
    const tight = withBoxes('card-portrait', 'back', {
      'r-details': [{ l: 4, t: 26, w: 46, h: 1 }],
      'r-info': [{ l: 4, t: 32, w: 46, h: 5 }],
      'r-foot': [{ l: 4, t: 38, w: 46, h: 5 }],
    });
    const text: string[] = [];
    const got = run(
      [B({ id: 'badge', kind: 'image', slot: 'print-image-1', keep: true })],
      'details',
      {
        design: tight,
        size: 'cr80p',
        text,
      },
    );
    expect(got).toContain('error:PAPER_BLOCK_KEEP:paper.blocks.regions.details.blocks.0');
    expect(text.find((t) => t.includes('badge'))).toMatch(/Kept block badge .* at cr80p\. /);
  });
  it('errors for a kept logo that cannot fit', () => {
    const tight = withBoxes('card-portrait', 'back', {
      'r-details': [{ l: 4, t: 26, w: 46, h: 1 }],
      'r-info': [{ l: 4, t: 32, w: 46, h: 5 }],
      'r-foot': [{ l: 4, t: 38, w: 46, h: 5 }],
    });
    const got = run([B({ id: 'mark', kind: 'logo', keep: true })], 'details', {
      design: tight,
      size: 'cr80p',
    });
    expect(got).toContain('error:PAPER_BLOCK_KEEP:paper.blocks.regions.details.blocks.0');
  });
  it('errors for a kept code that cannot fit', () => {
    const tight = withBoxes('card-portrait', 'back', {
      'r-details': [{ l: 4, t: 26, w: 46, h: 1 }],
      'r-info': [{ l: 4, t: 32, w: 46, h: 5 }],
      'r-foot': [{ l: 4, t: 38, w: 46, h: 5 }],
    });
    const got = run([B({ id: 'qr', kind: 'code', link: 'org-site', keep: true })], 'details', {
      design: tight,
      size: 'cr80p',
    });
    expect(got).toContain('error:PAPER_BLOCK_KEEP:paper.blocks.regions.details.blocks.0');
  });
  it('samples under the template options and faces', () => {
    calls.length = 0;
    run([note('a', 'x')], 'details', {
      extras: {
        faces: 'front',
        custom: { slots: new Map(), options: new Map([['layout', 'wide']]) },
      },
    });
    expect(calls[0]?.[5]).toEqual({ options: { layout: 'wide' }, faces: 'front' });
  });
});
