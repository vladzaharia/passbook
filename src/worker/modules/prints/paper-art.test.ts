import { describe, expect, it } from 'vitest';
import { EVENT_MANIFEST } from '../../../passkit/template/paper-fixtures.ts';
import { paperManifestIssues } from '../../../passkit/template/paper-static.ts';
import { missingPrintArt, printFiles } from './paper.ts';

const assets = [{ name: 'print-front.png' }, { name: 'print-back.png' }];

describe('print art named by the design', () => {
  it('finds a file by its name or its name without .png', () => {
    expect(printFiles(assets, { front: 'print-back' })['print-front']).toBe('print-back.png');
    expect(missingPrintArt(assets, { front: 'print-back', back: 'print' })).toEqual([]);
  });

  it('reports a name no file answers to', () => {
    expect(missingPrintArt(assets, { front: 'gone', back: 'print-back' })).toEqual(['gone']);
  });

  it('warns PAPER_ART at save time for the same name', () => {
    const issues = paperManifestIssues(
      {
        ...EVENT_MANIFEST,
        paper: { schema: 1, size: 'a4', barcode: 'qr', art: { front: 'gone' } },
      } as never,
      { images: ['print-front.png', 'print-front'] },
    );
    expect(issues.some((i) => i.code === 'PAPER_ART')).toBe(true);
  });
});
