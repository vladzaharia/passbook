import { describe, expect, it } from 'vitest';
import { type Analysis, analyzePackage } from './analyze.ts';
import { basicPackage, makePng } from './fixtures.ts';

const analyze = (files: Map<string, Uint8Array>, uploaded = true) =>
  analyzePackage(files, { uploaded, fallbackName: 'Fallback' });

describe('print art slots', () => {
  it('accepts every print slot in an upload and keeps them out of the pass', async () => {
    const names = [
      'print-front',
      'print-back',
      'print-logo',
      ...[1, 2, 3, 4, 5].map((n) => `print-sponsor-${n}`),
    ];
    const extra = Object.fromEntries(names.map((n) => [`${n}.png`, makePng(1100, 700)]));
    const result = await analyze(basicPackage(extra));
    expect('version' in result).toBe(true);
    const a = result as Analysis;
    expect(a.report.issues.filter((i) => i.severity === 'error')).toEqual([]);
    for (const n of names) {
      expect(a.files.has(`${n}.png`)).toBe(true);
      expect(a.assets.find((x) => x.name === `${n}.png`)).toMatchObject({
        slot: 'source',
        width: 1100,
        height: 700,
      });
    }
  });

  it('warns PAPER_ART_RES when an image is under 300 dpi at its largest use', async () => {
    const result = await analyze(
      basicPackage({ 'print-front.png': makePng(800, 500), 'print-logo.png': makePng(600, 300) }),
    );
    const issues = result.report.issues.filter((i) => i.code === 'PAPER_ART_RES');
    expect(issues.map((i) => [i.severity, i.path])).toEqual([['warning', 'print-front.png']]);
  });

  it('takes a rotated image of enough pixels', async () => {
    const result = await analyze(basicPackage({ 'print-front.png': makePng(700, 1100) }));
    expect(result.report.issues.some((i) => i.code === 'PAPER_ART_RES')).toBe(false);
  });

  it('refuses a print slot that is not a PNG', async () => {
    const result = await analyze(basicPackage({ 'print-back.png': new Uint8Array([1, 2, 3]) }));
    expect(result.report.ok).toBe(false);
    expect(result.report.issues).toContainEqual(
      expect.objectContaining({ code: 'IMAGE_INVALID', path: 'print-back.png' }),
    );
  });

  it('still refuses an unknown print name', async () => {
    const result = await analyze(basicPackage({ 'print-sponsor-6.png': makePng(400, 200) }));
    expect(result.report.issues).toContainEqual(
      expect.objectContaining({ code: 'NAME_NOT_ALLOWED' }),
    );
  });
});
