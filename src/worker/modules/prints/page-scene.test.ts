import { describe, expect, it, vi } from 'vitest';
import { paperContent } from '../../../passkit/template/paper-content.ts';
import { EVENT_MANIFEST, EVENT_PASS } from '../../../passkit/template/paper-fixtures.ts';
import { renderPrintPage } from '../../ssr/print-page.tsx';
import type { PrintPageModel } from './page.ts';
import { pageScene, printPageScene } from './page-scene.ts';
import { content, stub as logOnly, NAME, paper, pass } from './prints-scene-fixtures.ts';

vi.mock('../../../generated/print-designs.ts', async (original) => {
  const real = await original<typeof import('../../../generated/print-designs.ts')>();
  const { SIGNATURE } = await import('../../../passkit/print/layout-fixtures.ts');
  const { drawable } = await import('./prints-scene-design.ts');
  return { ...real, PRINT_DESIGNS: [drawable(SIGNATURE)] };
});
vi.mock('../scan/repo-org-clock.ts', () => ({ readOrgTimeZone: async () => 'Pacific/Auckland' }));
vi.mock('./pdf-spec-secrets.ts', () => ({
  doorSecrets: async () => ({ barcodeMessages: ['MSG-12345678'] }),
}));

const stub = () => {
  const { ctx, warn } = logOnly();
  return { ctx: { ...ctx, env: { DB: {} } } as typeof ctx, warn };
};

const CODE = 'PABCDEFGHIJKLMNOPQRSTUVWXYZ';
const ready = (title: string, over: Partial<PrintPageModel> = {}) =>
  ({
    state: 'ready',
    orgName: 'Harbour',
    mode: 'live',
    printId: 'pr1',
    design: paper(),
    content: content(title),
    code: CODE,
    generation: 1,
    mark: 'none',
    printedAt: Date.UTC(2026, 10, 19, 1, 2),
    files: {},
    stale: false,
    paperHash: 'a'.repeat(64),
    ...over,
  }) as Extract<PrintPageModel, { state: 'ready' }>;

const realContent = (design: ReturnType<typeof paper>) =>
  paperContent({
    passJson: EVENT_PASS,
    manifest: EVENT_MANIFEST,
    personalization: {},
    design,
    holderName: 'Ada',
  });

const html = async (model: ReturnType<typeof ready>, extra: Record<string, unknown> = {}) => {
  const { ctx } = stub();
  const scene = await printPageScene(ctx, pass, model);
  return renderPrintPage({
    model,
    scene,
    audience: 'holder',
    nonce: 'n0',
    pdfHref: '/p/t/print/pdf',
    ...extra,
  });
};

describe('print page through the engine', () => {
  it('draws the spec design with the SVG pen and reads the typed code in groups of four', async () => {
    const out = await html(ready('Night'));
    expect(out).toContain('data-scene');
    expect(out).toContain('<svg');
    expect(out).toContain('Night');
    expect(out).toContain('data-reading');
    expect(out).toContain('PABC, DEFG, HIJK, LMNO, PQRS, TUVW, XYZ');
  });

  it('keeps a guarded value off the page', async () => {
    for (const title of ['MSG-12345678', 'SCAN-9F3K-77Q', 'SER-1']) {
      const out = await html(ready(title));
      expect(out).not.toContain(title);
    }
  });

  it('opens the per-face PDFs on card stock instead of printing the page', async () => {
    const out = await html(ready('Night'));
    expect(out).toContain('href="/p/t/print/pdf?face=front"');
    expect(out).toContain('href="/p/t/print/pdf?face=back"');
    expect(out).not.toContain('data-act="print"');
    const withMode = await html(ready('Night'), { pdfHref: '/x/pdf?mode=test' });
    expect(withMode).toContain('href="/x/pdf?mode=test&amp;face=front"');
  });

  it('prints paper after the fonts are ready', async () => {
    const design = paper({ size: 'a4', design: 'nope' });
    const out = await html(ready('Night', { design, content: realContent(design) }));
    expect(out).toContain('data-act="print"');
    expect(out).toContain('document.fonts.ready.then(go,go)');
  });

  it('marks a Test pass in the scene', async () => {
    const live = await html(ready('Night'));
    const test = await html(ready('Night', { mode: 'test' }));
    expect(test).not.toBe(live);
    expect(test).toMatch(/TEST/);
  });

  it('falls back to the existing page, with a logged code, when the design is not in the registry', async () => {
    const { ctx, warn } = stub();
    const design = paper({ design: 'nope' });
    const model = ready('Night', { design, content: realContent(design) });
    expect(await printPageScene(ctx, pass, model)).toBeUndefined();
    expect(warn).not.toHaveBeenCalled();
    const out = renderPrintPage({ model, audience: 'holder', nonce: 'n0' });
    expect(out).not.toContain('data-scene');
    expect(out).toContain('pp-sheet');
  });

  it('logs the refusal and falls back when the engine cannot draw', async () => {
    const { ctx, warn } = stub();
    const scene = await pageScene(ctx, pass, {
      design: paper({ punch: true, design: NAME }),
      content: content('x'),
      code: CODE,
      mark: 'none',
      files: {},
    });
    expect(scene).toBeUndefined();
    expect(warn).toHaveBeenCalledWith(
      'prints.page_spec_fallback',
      expect.objectContaining({ code: 'PRINT_SPEC_FALLBACK' }),
    );
  });
});
