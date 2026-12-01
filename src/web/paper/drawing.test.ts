import { describe, expect, it } from 'vitest';
import { toSvg } from '../../shared/pass-view/barcode-svg.ts';
import { drawPaperCode } from './drawing.ts';

describe('drawPaperCode', () => {
  it('draws Code 39 as a linear symbol with a 10 module quiet zone', () => {
    const d = drawPaperCode(toSvg, 'code39', 'AB-12');
    expect(d).toMatchObject({ kind: 'code39', quiet: 10 });
    // 7 characters (start and stop included) of 16 modules, less the last gap.
    expect(d?.modules).toBe(111);
    expect(d?.paths.every((p) => p.strokeWidth)).toBe(true);
  });

  it('refuses text Code 39 cannot carry', () => {
    expect(drawPaperCode(toSvg, 'code39', 'ab_12')).toBeUndefined();
  });

  it('still draws QR and Code 128', () => {
    expect(drawPaperCode(toSvg, 'qr', 'x')?.kind).toBe('qr');
    expect(drawPaperCode(toSvg, 'code128', 'x')?.kind).toBe('code128');
  });
});
