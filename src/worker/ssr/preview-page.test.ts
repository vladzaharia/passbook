import { describe, expect, it, vi } from 'vitest';
import { paperContent } from '../../passkit/template/paper-content-static.ts';
import { EVENT_MANIFEST, EVENT_PASS } from '../../passkit/template/paper-fixtures.ts';
import { PAPER_COPY } from '../../shared/copy/print.ts';
import { normalize } from '../../shared/pass-view/index.ts';
import { pageScene } from '../modules/prints/page-scene.ts';
import {
  stub as logOnly,
  paper,
  pass,
  content as sampleContent,
} from '../modules/prints/prints-scene-fixtures.ts';
import { PREVIEW_SAMPLE_CODE, renderPreviewPage } from './preview-page.tsx';
import { sceneImages } from './scene-sheet.tsx';

vi.mock('../../generated/print-designs.ts', async (original) => {
  const real = await original<typeof import('../../generated/print-designs.ts')>();
  const { SIGNATURE } = await import('../../passkit/print/layout-fixtures.ts');
  const { drawable } = await import('../modules/prints/prints-scene-design.ts');
  return { ...real, PRINT_DESIGNS: [drawable(SIGNATURE)] };
});
vi.mock('../modules/scan/repo-org-clock.ts', () => ({
  readOrgTimeZone: async () => 'Pacific/Auckland',
}));
vi.mock('../modules/prints/pdf-spec-brand.ts', () => ({
  brandColours: async () => undefined,
  orgSiteOf: async () => 'https://harbour.test',
}));
vi.mock('../modules/prints/pdf-spec-secrets.ts', () => ({
  doorSecrets: async () => ({ scanCode: 'SCAN-9F3K-77Q', barcodeMessages: ['MSG-12345678'] }),
}));

const view = normalize(EVENT_PASS, {
  assets: {},
  locale: 'en',
  now: new Date('2026-11-19T00:00:00Z'),
  timeZone: 'UTC',
});

async function page(title: string, design = paper(), mode: 'live' | 'test' = 'test') {
  const { ctx, warn } = logOnly();
  const withEnv = { ...ctx, env: { DB: {} } } as typeof ctx;
  const body = sampleContent(title);
  const scene = await pageScene(withEnv, pass, {
    design,
    content: body,
    code: PREVIEW_SAMPLE_CODE,
    mode,
    mark: 'none',
    preview: true,
    files: { logo: 'logo@3x.png' },
  });
  const legacy = paperContent({
    passJson: EVENT_PASS,
    manifest: EVENT_MANIFEST,
    personalization: {},
    design,
    holderName: 'Ada',
  });
  const html = renderPreviewPage({
    view,
    wallets: null,
    passTitle: 'Night',
    nonce: 'n0',
    paper: {
      content: scene ? body : legacy,
      design,
      drawing: undefined,
      mark: 'none',
      assets: {},
      ...(scene
        ? { scene, images: sceneImages({ logo: 'logo@3x.png' }, (n) => `/preview/l/assets/${n}`) }
        : {}),
    },
  });
  return { html, warn, scene };
}

describe('preview page paper pane', () => {
  it('draws the spec design through the SVG pen with the sample code, Test marked', async () => {
    const { html, scene } = await page('Night');
    expect(scene).toBeDefined();
    expect(html).toContain('data-scene');
    expect(html).toContain(
      'H 6 K 3, 4 V 5 J, W 3 T 8, 3 4 M M, 4 9 4 V, M 3 W 5, 9 W 3 W, W K 9 J',
    );
    expect(html.slice(html.indexOf('data-scene'))).toContain(PAPER_COPY.testMark);
  });

  it('has no Test watermark in a Live scene', async () => {
    const { html } = await page('Night', paper(), 'live');
    expect(html.slice(html.indexOf('data-scene'))).not.toContain(PAPER_COPY.testMark);
  });

  it('puts the print fonts in the nonced style', async () => {
    const { html } = await page('Night');
    const styles = [...html.matchAll(/<style([^>]*)>([\s\S]*?)<\/style>/g)];
    const fonts = styles.filter((m) => m[2]?.includes('PB Print'));
    expect(fonts).toHaveLength(1);
    expect(fonts[0]?.[1]).toBe(' nonce="n0"');
  });

  it('keeps a guarded value off the pane', async () => {
    for (const title of ['MSG-12345678', 'SCAN-9F3K-77Q']) {
      expect((await page(title)).html).not.toContain(title);
    }
  });

  it('draws the existing ticket for a template without a spec design', async () => {
    const { html, scene } = await page('Night', paper({ design: 'nope' }));
    expect(scene).toBeUndefined();
    expect(html).not.toContain('data-scene');
    expect(html).toContain('pp-sheet');
  });
});
