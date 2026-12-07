import { describe, expect, it, vi } from 'vitest';
import { layoutScene } from '../../../passkit/print/layout.ts';
import type { PrintDesign } from '../../../passkit/print/schema.ts';
import { DEMO_PRINT_CODE } from '../../../shared/print-code.ts';
import { PREVIEW_SCAN_CODE } from '../templates/build-check.ts';
import { renderSpecPdf, specDesignOf } from './pdf-spec.ts';
import { specInput } from './pdf-spec-input.ts';
import { opts, paper, pass, REAL_PRINT_CODE, sheet, stub } from './prints-scene-fixtures.ts';

vi.mock('../../../generated/print-designs.ts', async (original) => {
  const real = await original<typeof import('../../../generated/print-designs.ts')>();
  const { SIGNATURE } = await import('../../../passkit/print/layout-fixtures.ts');
  const { drawable } = await import('./prints-scene-design.ts');
  return { ...real, PRINT_DESIGNS: [drawable(SIGNATURE)] };
});

const spec = () => specDesignOf(paper()) as PrintDesign;
const scene = (over: Parameters<typeof sheet>[1] = {}) =>
  layoutScene(specInput(pass, sheet('Night', over), spec(), 'Pacific/Auckland'));

describe('org settings reach the scene', () => {
  it('passes a custom palette and design options through', () => {
    const base = JSON.stringify(scene());
    const custom = { bg: '#102030', fg: '#ffffff', accent: '#ff0000' };
    expect(JSON.stringify(scene({ design: paper({ palette: custom }) }))).not.toBe(base);
    const thin = paper({
      custom: { slots: new Map(), options: new Map([['band', 'thin']]) },
    });
    expect(JSON.stringify(scene({ design: thin }))).not.toBe(base);
  });
});

describe('credentials', () => {
  it('give the guard the barcode messages and the lookup', () => {
    const input = specInput(
      pass,
      sheet('x', {
        secrets: { scanCode: null, barcodeMessages: ['MSG-12345678'], lookup: 'M-48213' },
      }),
      spec(),
      'UTC',
    );
    expect(input.credentials).toMatchObject({
      barcodeMessages: ['MSG-12345678'],
      lookup: 'M-48213',
    });
  });

  it('keep a barcode message and a lookup off the paper', async () => {
    const { pdfText } = await import('./pdf-read.ts');
    const { ctx } = stub();
    const secrets = { scanCode: null, barcodeMessages: ['MSG-12345678'], lookup: 'M-48213' };
    for (const title of ['MSG-12345678', 'Member M-48213']) {
      const out = await renderSpecPdf(ctx, pass, spec(), sheet(title, { secrets }), opts);
      expect(out).toBeInstanceOf(Uint8Array);
      const text = await pdfText(out as Uint8Array);
      expect(text).not.toContain('12345678');
      expect(text).not.toContain('48213');
    }
  });
});

describe('an incomplete scene is never shipped', () => {
  it('refuses when the guard blanks the code slot', async () => {
    const { ctx, warn } = stub();
    const secrets = { scanCode: REAL_PRINT_CODE, barcodeMessages: [] };
    const out = await renderSpecPdf(ctx, pass, spec(), sheet('x', { secrets }), opts);
    expect(out).toEqual({ refused: 'blanked:code', engineFailure: false });
    expect(warn.mock.calls[0]?.[1].reason).toBe('blanked:code');
  });

  it.each([
    ['the demo print code', DEMO_PRINT_CODE],
    ['the preview scan code', PREVIEW_SCAN_CODE],
  ])('refuses a real pass whose code is %s', async (_name, sample) => {
    for (const real of [
      { code: sample, secrets: undefined },
      {
        code: sheet('x').code,
        secrets: { scanCode: sample, barcodeMessages: [] },
      },
    ]) {
      const { ctx, warn } = stub();
      const out = await renderSpecPdf(
        ctx,
        pass,
        spec(),
        sheet('x', { code: real.code, ...(real.secrets ? { secrets: real.secrets } : {}) }),
        opts,
      );
      expect(out).toEqual({ refused: 'sample:code', engineFailure: false });
      expect(warn.mock.calls[0]?.[1].reason).toBe('sample:code');
    }
  });

  it('still draws when only a text slot is blanked', async () => {
    const { ctx } = stub();
    const out = await renderSpecPdf(ctx, pass, spec(), sheet('SCAN-9F3K-77Q'), opts);
    expect(out).toBeInstanceOf(Uint8Array);
  });
});
