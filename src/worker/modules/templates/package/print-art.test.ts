import { describe, expect, it } from 'vitest';
import { type Analysis, analyzePackage } from './analyze.ts';
import { basicPackage, makePng } from './fixtures.ts';
import { crc32 } from './hash.ts';

const analyze = (files: Map<string, Uint8Array>, uploaded = true) =>
  analyzePackage(files, { uploaded, fallbackName: 'Fallback' });

/** The PNG with a private ancillary chunk before IEND, so it is exactly `size` bytes long. */
function padTo(png: Uint8Array, size: number): Uint8Array {
  const data = size - png.length - 12;
  const chunk = new Uint8Array(12 + data);
  const view = new DataView(chunk.buffer);
  view.setUint32(0, data);
  chunk.set([0x70, 0x72, 0x56, 0x74], 4);
  view.setUint32(8 + data, crc32(chunk, 4, 8 + data));
  const out = new Uint8Array(size);
  out.set(png.subarray(0, png.length - 12));
  out.set(chunk, png.length - 12);
  out.set(png.subarray(png.length - 12), png.length - 12 + chunk.length);
  return out;
}
const errors = (r: { report: { issues: { severity: string; code: string }[] } }) =>
  r.report.issues.filter((i) => i.severity === 'error').map((i) => i.code);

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

  it('names the print image in a bad-PNG message', async () => {
    const result = await analyze(basicPackage({ 'print-back.png': new Uint8Array([1, 2, 3]) }));
    const issue = result.report.issues.find((i) => i.code === 'IMAGE_INVALID');
    expect(issue?.message).toMatch(/^print-back\.png: /);
  });

  it('takes 4 MP but not one pixel row more', async () => {
    const at = await analyze(basicPackage({ 'print-front.png': makePng(2000, 2000) }));
    expect(errors(at)).toEqual([]);
    const over = await analyze(basicPackage({ 'print-front.png': makePng(2000, 2001) }));
    expect(errors(over)).toContain('IMAGE_INVALID');
  });

  it('takes 4 MB but not one byte more', async () => {
    const base = makePng(1100, 700);
    expect(
      errors(await analyze(basicPackage({ 'print-front.png': padTo(base, 4_000_000) }))),
    ).toEqual([]);
    const over = await analyze(basicPackage({ 'print-front.png': padTo(base, 4_000_001) }));
    expect(over.report.issues).toContainEqual(
      expect.objectContaining({
        code: 'IMAGE_INVALID',
        message: 'print-front.png: The image is over 4 MB.',
      }),
    );
  });

  it('leaves the cap of other images alone', async () => {
    const result = await analyze(basicPackage({ 'logo.png': makePng(2000, 2000) }));
    expect(errors(result)).toContain('IMAGE_INVALID');
  });
});
