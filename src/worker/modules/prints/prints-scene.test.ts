import { env } from 'cloudflare:test';
import { PDFDocument } from 'pdf-lib';
import { describe, expect, it, vi } from 'vitest';
import type { PaperDesign } from '../../../passkit/template/paper.ts';
import type { PaperContent } from '../../../passkit/template/paper-content.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import type { Pass } from '../passes/repo-map.ts';
import { pdfText } from './pdf-read.ts';
import { renderSpecPdf, specDesignOf } from './pdf-spec.ts';
import { pdfKey } from './pdf-store.ts';
import { pdfKit } from './pdf-test-fixtures.ts';

vi.mock('../../../generated/print-designs.ts', async (original) => {
  const real = await original<typeof import('../../../generated/print-designs.ts')>();
  const { SIGNATURE } = await import('../../../passkit/print/layout-fixtures.ts');
  return { ...real, PRINT_DESIGNS: [SIGNATURE] };
});

const NAME = 'fixture-signature';
const paper = (extra: Partial<PaperDesign> = {}): PaperDesign => ({
  size: 'cr80',
  barcode: 'qr',
  fields: [],
  holder: true,
  ink: 'colour',
  fold: true,
  buddy: false,
  derived: false,
  design: NAME,
  ...extra,
});
const content = (title: string): PaperContent =>
  ({
    brand: 'Harbour',
    ink: 'colour',
    colors: { bg: '#1d3557', fg: '#ffffff', label: '#e63946' },
    bound: { 'role:title': title, 'role:terms': 'Valid for one entry.' },
  }) as unknown as PaperContent;
const pass = {
  id: 'p1',
  scanCode: 'SCAN-9F3K-77Q',
  serial: 'SER-1',
  authToken: 'a',
  downloadToken: 'd',
  webServiceUrl: 'https://x.test/w',
} as unknown as Pass;
const sheet = (title: string, over: Partial<Parameters<typeof renderSpecPdf>[3]> = {}) => ({
  design: paper(),
  content: content(title),
  code: 'PABCDEFGHIJKLMNOPQRSTUVWXYZ',
  mark: 'none' as const,
  images: {},
  ...over,
});
const stub = () => {
  const warn = vi.fn();
  return { ctx: { log: { warn } } as unknown as ServiceContext, warn };
};
const opts = {
  assets: env.ASSETS,
  zone: 'Pacific/Auckland',
  face: 'all' as const,
  turn: 0 as const,
};

describe('spec designs', () => {
  it('names a registry design by id, and not an unknown or frameless one', () => {
    expect(specDesignOf(paper())?.id).toBe(NAME);
    expect(specDesignOf(paper({ design: undefined }))).toBeUndefined();
    expect(specDesignOf(paper({ design: 'nope' }))).toBeUndefined();
    expect(specDesignOf(paper({ size: 'a4' }))).toBeUndefined();
  });

  it('draws both faces of a card through the scene', async () => {
    const { ctx, warn } = stub();
    const bytes = await renderSpecPdf(ctx, pass, specDesignOf(paper())!, sheet('Night Two'), opts);
    const doc = await PDFDocument.load(bytes!);
    expect(doc.getPageCount()).toBe(2);
    expect(await pdfText(bytes!)).toContain('Night Two');
    expect(warn).not.toHaveBeenCalled();
  });

  it('turns faces and the solo frame through the scene', async () => {
    const { ctx } = stub();
    const spec = specDesignOf(paper())!;
    const front = await renderSpecPdf(ctx, pass, spec, sheet('Night Two'), {
      ...opts,
      face: 'front',
    });
    expect((await PDFDocument.load(front!)).getPageCount()).toBe(1);
    const solo = await renderSpecPdf(
      ctx,
      pass,
      spec,
      sheet('Night Two', { design: paper({ faces: 'front' }) }),
      opts,
    );
    expect((await PDFDocument.load(solo!)).getPageCount()).toBe(1);
  });

  it('keeps a guarded-out value off the page', async () => {
    const { ctx } = stub();
    const bytes = await renderSpecPdf(
      ctx,
      pass,
      specDesignOf(paper())!,
      sheet('SCAN-9F3K-77Q'),
      opts,
    );
    expect(await pdfText(bytes!)).not.toContain('9F3K');
  });

  it('falls back with a logged code when the engine refuses', async () => {
    const { ctx, warn } = stub();
    const spec = specDesignOf(paper())!;
    // The solo frame has no back page.
    const none = await renderSpecPdf(
      ctx,
      pass,
      spec,
      sheet('x', { design: paper({ faces: 'front' }) }),
      { ...opts, face: 'back' },
    );
    expect(none).toBeNull();
    const test = await renderSpecPdf(ctx, pass, spec, sheet('x', { mode: 'test' }), opts);
    expect(test).toBeNull();
    const home = await renderSpecPdf(
      ctx,
      pass,
      spec,
      sheet('x', { design: paper({ sheet: 'a4' }) }),
      opts,
    );
    expect(home).toBeNull();
    expect(warn.mock.calls.map((c) => [c[1].code, c[1].reason])).toEqual([
      ['PRINT_SPEC_FALLBACK', 'engine'],
      ['PRINT_SPEC_FALLBACK', 'test-mark'],
      ['PRINT_SPEC_FALLBACK', 'sheet'],
    ]);
  });
});

describe('spec design through the service', () => {
  it('draws with the scene, keys and caches by design id and version, and falls back without a design', async () => {
    const { kit, printPass, mint, staffPdf } = await pdfKit();
    const pass = await printPass({ schema: 1, size: 'cr80', barcode: 'qr', design: NAME });
    const print = await mint(pass.id);
    const res = await staffPdf(pass.id);
    expect(res.status).toBe(200);
    const bytes = new Uint8Array(await res.arrayBuffer());
    // The legacy drawing sets a title and producer; the scene pen does not.
    expect((await PDFDocument.load(bytes)).getTitle()).toBeUndefined();
    const listed = await kit.env.BUCKET.list({
      prefix: `prints/${kit.org.id}/${pass.id}/${print.id}/`,
    });
    expect(listed.objects.map((o) => o.key.split('/').pop())).toEqual([
      expect.stringMatching(/^staff\.all\.0\.fixture-signature-[0-9a-f]{8}\.pdf$/),
    ]);
    expect(await kit.env.BUCKET.head(pdfKey(kit.org.id, pass.id, print.id))).toBeNull();

    const plain = await printPass({ schema: 1, size: 'cr80', barcode: 'qr' });
    await mint(plain.id);
    const legacy = new Uint8Array(await (await staffPdf(plain.id)).arrayBuffer());
    expect((await PDFDocument.load(legacy)).getTitle()).toContain('ticket');
  });
});
