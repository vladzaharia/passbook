import { describe, expect, it } from 'vitest';
import { Block } from '../print/blocks/schema.ts';
import { EXTRAS, REGIONS } from '../print/layout-fixtures.ts';
import { blockIssues } from './paper-block-issues.ts';
import type { PaperExtras } from './paper-extras.ts';

function run(
  blocks: unknown[],
  images?: string[],
  region: 'details' | 'info' | 'cutout' = 'details',
  size: 'cr80' | 'letter' = 'cr80',
) {
  return runIn({ [region]: blocks }, images, size);
}
function runIn(
  regions: Record<string, unknown[]>,
  images?: string[],
  size: 'cr80' | 'letter' = 'cr80',
  orgSite?: string | null,
) {
  const got: string[] = [];
  const report = (kind: string) => (code: string, _m: string, path: string) =>
    got.push(`${kind}:${code}:${path}`);
  blockIssues(
    {
      size,
      images,
      ...(orgSite === undefined ? {} : { orgSite }),
      extras: {
        blocks: {
          regions: Object.fromEntries(
            Object.entries(regions).map(([r, bs]) => [
              r,
              { blocks: bs.map((b) => Block.parse(b)) },
            ]),
          ),
        },
      } as unknown as PaperExtras,
      error: report('error'),
      warn: report('warn'),
      fieldCarries: () => undefined,
    },
    size === 'letter' ? REGIONS : EXTRAS,
  );
  return got;
}
const kinds = (got: string[]) => got.filter((g) => !g.includes('PAPER_BLOCK_FIT'));
const code = (o: object = {}) => ({ id: 'qr', kind: 'code', link: 'org-site', ...o });
const image = (slot: string) => ({ id: 'im', kind: 'image', slot });

describe('media kind checks', () => {
  it('accepts an org-site code and a shipped image', () => {
    expect(kinds(run([code(), image('print-image-1')], ['print-image-1']))).toEqual([]);
  });
  it('refuses a field link with a stable code', () => {
    expect(run([code({ link: { field: 'ticket' } })])).toEqual([
      'error:PAPER_BLOCK_CODE:paper.blocks.regions.details.blocks.0.link',
    ]);
  });
  it('refuses a second code in a region', () => {
    expect(run([code(), code({ id: 'qr2' })])).toEqual([
      'error:PAPER_BLOCK_CODE:paper.blocks.regions.details.blocks.1',
    ]);
  });
  it('warns when the template ships no such image, and only when it knows its images', () => {
    expect(run([image('print-image-2')], ['print-image-1'])).toEqual([
      'warn:PAPER_BLOCK_IMAGE:paper.blocks.regions.details.blocks.0.slot',
    ]);
    expect(run([image('print-image-2')])).toEqual([]);
  });
  it('warns when a region takes no such kind, and refuses a code where none is allowed', () => {
    const got = run([image('print-image-1')], undefined, 'cutout', 'letter');
    expect(got.filter((g) => g.includes('PAPER_BLOCK_REGION'))).toEqual([
      'warn:PAPER_BLOCK_REGION:paper.blocks.regions.cutout.blocks.0',
    ]);
    expect(run([code()], undefined, 'cutout', 'letter')).toContain(
      'error:PAPER_BLOCK_CODE:paper.blocks.regions.cutout.blocks.0',
    );
  });
  it('counts per face: a code in two regions, a third image, a fourth kept block', () => {
    expect(
      runIn({ details: [code()], info: [code({ id: 'qr2' })] }).filter((g) =>
        g.startsWith('error:PAPER_BLOCK_CODE:'),
      ),
    ).toHaveLength(1);
    const im = (id: string) => ({ id, kind: 'image', slot: 'print-image-1' });
    expect(
      runIn({ details: [im('a'), im('b')], info: [im('c')] }, ['print-image-1']).some((g) =>
        g.startsWith('error:PAPER_BLOCK:'),
      ),
    ).toBe(true);
    const keep = (id: string) => ({ id, kind: 'note', text: 'x', keep: true });
    expect(
      runIn({ details: [keep('a'), keep('b')], info: [keep('c'), keep('d')] }).filter((g) =>
        g.startsWith('error:PAPER_BLOCK:'),
      ),
    ).toHaveLength(1);
    expect(
      runIn({ details: [keep('a'), keep('b')], info: [keep('c'), keep('d')] }).some((g) =>
        g.includes('PAPER_BLOCK_KEEP'),
      ),
    ).toBe(false);
  });
  it('refuses a stored code on a face with no room for one', () => {
    expect(kinds(runIn({ details: [code()] }, undefined, 'letter'))).toEqual([]);
    expect(
      runIn({ cutout: [code()] }, undefined, 'letter').some((g) => g.includes('PAPER_BLOCK_CODE')),
    ).toBe(true);
  });
  it('T3: a list for a region the design does not draw is a warning, not an error', () => {
    const n = [{ id: 'n', kind: 'note', text: 'n' }];
    const got = runIn(
      { lead: n, details: n, stub: n, info: n, foot: n, cutout: n },
      undefined,
      'cr80',
    );
    expect(got.filter((g) => g.startsWith('error:'))).toEqual([]);
    expect(got.some((g) => /^warn:PAPER_BLOCK_REGION:paper\.blocks\.regions\.\w+$/.test(g))).toBe(
      true,
    );
  });
  it('an org-site code with no org site: a kept one is an error, another a warning', () => {
    const at = 'paper.blocks.regions.details.blocks.0';
    expect(runIn({ details: [code({ keep: true })] }, undefined, 'cr80', null)).toContain(
      `error:PAPER_BLOCK_KEEP:${at}`,
    );
    const got = runIn({ details: [code()] }, undefined, 'cr80', null);
    expect(got).toContain(`warn:PAPER_BLOCK_CODE:${at}`);
    expect(got.some((g) => g.startsWith('error:'))).toBe(false);
  });
  it('an org site, or no org at all, adds nothing', () => {
    const blocks = { details: [code({ keep: true })] };
    const none = runIn(blocks);
    expect(runIn(blocks, undefined, 'cr80', 'https://x.test')).toEqual(none);
  });
});
