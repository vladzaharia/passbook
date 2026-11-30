import { describe, expect, it, vi } from 'vitest';
import { layoutScene } from '../../../passkit/print/layout.ts';
import type { PrintDesign } from '../../../passkit/print/schema.ts';
import { renderSpecPdf, specDesignOf, specInput } from './pdf-spec.ts';
import { content, opts, paper, pass, sheet, stub } from './prints-scene-fixtures.ts';

vi.mock('../../../generated/print-designs.ts', async (original) => {
  const real = await original<typeof import('../../../generated/print-designs.ts')>();
  const { SIGNATURE } = await import('../../../passkit/print/layout-fixtures.ts');
  const { drawable } = await import('./prints-scene-design.ts');
  return { ...real, PRINT_DESIGNS: [drawable(SIGNATURE)] };
});

const spec = () => specDesignOf(paper()) as PrintDesign;
const scene = (over: Parameters<typeof sheet>[1] = {}) =>
  layoutScene(specInput(pass, sheet('Night', over), spec(), 'Pacific/Auckland'));

describe('org settings reach the scene or refuse', () => {
  it('passes a custom palette and design options through', () => {
    const base = JSON.stringify(scene());
    const custom = { bg: '#102030', fg: '#ffffff', accent: '#ff0000' };
    expect(JSON.stringify(scene({ design: paper({ palette: custom }) }))).not.toBe(base);
    const thin = paper({
      custom: { slots: new Map(), options: new Map([['band', 'thin']]) },
    });
    expect(JSON.stringify(scene({ design: thin }))).not.toBe(base);
  });

  it.each([
    [
      'custom.slots',
      { custom: { slots: new Map([['title', { hide: true as const }]]), options: new Map() } },
    ],
    ['palette', { palette: 'brand' as const }],
    ['art', { art: { front: 'hero' } }],
    ['art', { art: { back: 'hero' } }],
    ['art', { art: { focus: [0.2, 0.8] as [number, number] } }],
    ['back', { back: [{ text: 'Bring ID' }] }],
    ['punch', { punch: true }],
    ['logo', { logo: 'hide' as const }],
  ])('refuses an unsupported %s with a logged fallback', async (key, extra) => {
    const { ctx, warn } = stub();
    const out = await renderSpecPdf(ctx, pass, spec(), sheet('x', { design: paper(extra) }), opts);
    expect(out).toEqual({ refused: `unsupported:${key}`, engineFailure: false });
    expect(warn.mock.calls[0]?.[1]).toMatchObject({
      code: 'PRINT_SPEC_FALLBACK',
      reason: `unsupported:${key}`,
    });
  });

  it('does not refuse the keys at their no-op values', async () => {
    const { ctx, warn } = stub();
    const out = await renderSpecPdf(
      ctx,
      pass,
      spec(),
      sheet('x', {
        design: paper({ punch: false, logo: 'show', palette: 'pass', back: [], art: {} }),
      }),
      opts,
    );
    expect(out).toBeInstanceOf(Uint8Array);
    expect(warn).not.toHaveBeenCalled();
  });
});

describe('credentials', () => {
  it('give the guard the barcode messages and the lookup', () => {
    const input = specInput(
      pass,
      sheet('x', { secrets: { barcodeMessages: ['MSG-12345678'], lookup: 'M-48213' } }),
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
    const secrets = { barcodeMessages: ['MSG-12345678'], lookup: 'M-48213' };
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
    const clash = { ...pass, scanCode: 'PABCDEFGHIJKLMNOPQRSTUVWXYZ' } as typeof pass;
    const out = await renderSpecPdf(ctx, clash, spec(), sheet('x'), opts);
    expect(out).toEqual({ refused: 'blanked:code', engineFailure: false });
    expect(warn.mock.calls[0]?.[1].reason).toBe('blanked:code');
  });

  it('still draws when only a text slot is blanked', async () => {
    const { ctx } = stub();
    const out = await renderSpecPdf(ctx, pass, spec(), sheet('SCAN-9F3K-77Q'), opts);
    expect(out).toBeInstanceOf(Uint8Array);
  });

  it('refuses a design with a slot type that has no drawer', async () => {
    const { ctx } = stub();
    const base = spec();
    const front = base.formats['card-landscape']?.front;
    const withRule = {
      ...base,
      formats: {
        ...base.formats,
        'card-landscape': {
          ...base.formats['card-landscape'],
          front: {
            ...front,
            slots: [
              ...(front?.slots ?? []),
              { id: 'r', type: 'rule', box: { l: 0, t: 0, w: 5, h: 1 } },
            ],
          },
        },
      },
    } as unknown as PrintDesign;
    const out = await renderSpecPdf(ctx, pass, withRule, sheet('x', { design: paper() }), opts);
    expect(out).toEqual({ refused: 'undrawn:rule', engineFailure: false });
    expect(content('x')).toBeDefined();
  });
});
