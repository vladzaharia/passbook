import { describe, expect, it } from 'vitest';
import { EVENT_MANIFEST } from './paper-fixtures.ts';
import { paperManifestIssues } from './paper-static.ts';

const issuesFor = (block: object) =>
  paperManifestIssues({
    ...EVENT_MANIFEST,
    paper: {
      schema: 1,
      size: 'a4',
      barcode: 'qr',
      blocks: { regions: { info: { blocks: [block] } } },
    },
  } as never).filter((i) => i.path?.endsWith('.blocks.0'));

const tooLong = { id: 'rules', kind: 'note', text: 'x'.repeat(501) };

describe('a block this version cannot read', () => {
  it('is an error naming the block when it carried keep', () => {
    const got = issuesFor({ ...tooLong, keep: true });
    expect(got.map((i) => `${i.severity}:${i.code}`)).toEqual(['error:PAPER_BLOCK_KEEP']);
    expect(got[0]?.message).toContain('rules');
    expect(got[0]?.path).toBe('paper.blocks.regions.info.blocks.0');
  });
  it('stays a warning without keep', () => {
    expect(issuesFor(tooLong).map((i) => `${i.severity}:${i.code}`)).toEqual([
      'warning:PAPER_BLOCK',
    ]);
  });
});
