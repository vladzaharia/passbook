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
  const got: string[] = [];
  const report = (kind: string) => (code: string, _m: string, path: string) =>
    got.push(`${kind}:${code}:${path}`);
  blockIssues(
    {
      size,
      images,
      extras: {
        blocks: { regions: { [region]: { blocks: blocks.map((b) => Block.parse(b)) } } },
      } as unknown as PaperExtras,
      error: report('error'),
      warn: report('warn'),
      fieldCarries: () => undefined,
    },
    size === 'letter' ? REGIONS : EXTRAS,
  );
  return got;
}
const code = (o: object = {}) => ({ id: 'qr', kind: 'code', link: 'org-site', ...o });
const image = (slot: string) => ({ id: 'im', kind: 'image', slot });

describe('media kind checks', () => {
  it('accepts an org-site code and a shipped image', () => {
    expect(run([code(), image('print-image-1')], ['print-image-1'])).toEqual([]);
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
});
