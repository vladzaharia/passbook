import { env } from 'cloudflare:test';
import { PDFDocument, PDFName } from 'pdf-lib';
import { describe, expect, it } from 'vitest';
import { PrintPdfQuerySchema } from '../../../shared/contracts/prints.ts';
import { readPdf } from './pdf-read.ts';
import { renderPdf } from './pdf-render.ts';
import { sheet } from './pdf-render-fixtures.ts';
import { pdfKey } from './pdf-store.ts';
import { pdfKit } from './pdf-test-fixtures.ts';

const PT = 72 / 25.4;
const TURN = /-1 0 0 -1 /;
const render = (size: 'cr80' | 'cr80p' | 'a4', options: { face?: never } | object = {}) =>
  renderPdf([sheet('membership', size)], { assets: env.ASSETS, ...options });

describe('faces on a card', () => {
  it.each([
    ['all', 2],
    ['front', 1],
    ['back', 1],
  ] as const)('cr80 face=%s draws %i page(s) at the card size', async (face, pages) => {
    const read = await readPdf(await render('cr80', { face }));
    expect(read).toHaveLength(pages);
    for (const p of read) {
      expect(p.size.w).toBeCloseTo(85.6 * PT, 0);
      expect(p.size.h).toBeCloseTo(54 * PT, 0);
    }
  });

  it('cr80p pages are portrait', async () => {
    const [front] = await readPdf(await render('cr80p', { face: 'front' }));
    expect(front?.size.h).toBeGreaterThan(front?.size.w ?? 0);
  });

  it('does not filter a paper size', async () => {
    expect(await readPdf(await render('a4', { face: 'back' }))).toHaveLength(1);
  });

  it.each([
    ['all', 0, [false, false]],
    ['all', 180, [false, true]],
    ['front', 180, [false]],
    ['back', 0, [false]],
    ['back', 180, [true]],
  ] as const)('face=%s turn=%i turns pages %j', async (face, turn, turned) => {
    const read = await readPdf(await render('cr80', { face, turn }));
    expect(read.map((p) => TURN.test(p.content))).toEqual(turned);
  });
});

describe('viewer preferences', () => {
  it.each(['cr80', 'a4'] as const)('%s sets scaling, tray and simplex', async (size) => {
    const doc = await PDFDocument.load(await render(size));
    const prefs = doc.catalog.getViewerPreferences();
    expect(prefs?.getPrintScaling()).toBe('None');
    expect(prefs?.getPickTrayByPDFSize()).toBe(true);
    expect(prefs?.getDuplex()).toBe('Simplex');
    expect(doc.catalog.has(PDFName.of('ViewerPreferences'))).toBe(true);
  });
});

describe('pure black on a card', () => {
  it.each(['cr80', 'cr80p'] as const)('%s code and text are 0 0 0 rg', async (size) => {
    const [front, back] = await readPdf(await render(size));
    expect(front?.content).toContain('0 0 0 rg');
    expect(back?.content).toContain('0 0 0 rg');
    // The body text no longer uses the near-black #14171F.
    expect(back?.content).not.toMatch(/0\.07\d* 0\.09\d* 0\.12\d* rg/);
  });

  it('draws a badge back in pure black too', async () => {
    const bytes = await renderPdf([sheet('membership', 'cr80', { content: { photo: true } })], {
      assets: env.ASSETS,
    });
    const [, back] = await readPdf(bytes);
    expect(back?.content).not.toMatch(/0\.07\d* 0\.09\d* 0\.12\d* rg/);
  });
});

describe('query', () => {
  it('defaults to all faces, upright', () => {
    expect(PrintPdfQuerySchema.parse({})).toEqual({ face: 'all', turn: '0' });
    expect(PrintPdfQuerySchema.safeParse({ face: 'side' }).success).toBe(false);
    expect(PrintPdfQuerySchema.safeParse({ turn: '90' }).success).toBe(false);
  });
});

describe('staff PDF faces', () => {
  it('stores each face and turn under its own key and serves it', async () => {
    const { kit, printPass, mint } = await pdfKit();
    const pass = await printPass({ schema: 1, size: 'cr80', barcode: 'qr' });
    const print = await mint(pass.id);
    const get = (q: string) =>
      kit.api(`/passes/${pass.id}/print/pdf${q}`, { headers: kit.auth.admin() });
    expect((await get('')).status).toBe(200);
    expect((await get('?face=back&turn=180')).status).toBe(200);
    expect((await get('?face=sideways')).status).toBe(422);
    const bucket = kit.env.BUCKET;
    expect(await bucket.head(pdfKey(kit.org.id, pass.id, print.id))).not.toBeNull();
    const back = pdfKey(kit.org.id, pass.id, print.id, 'staff', 'back', 180);
    expect(await bucket.head(back)).not.toBeNull();
    expect(await bucket.head(pdfKey(kit.org.id, pass.id, print.id, 'staff', 'front'))).toBeNull();
    const object = await bucket.get(back);
    const pages = await readPdf(new Uint8Array((await object?.arrayBuffer()) ?? []));
    expect(pages).toHaveLength(1);
  });

  it('keeps one stored copy for a size that ignores face and turn', async () => {
    const { kit, printPass, mint } = await pdfKit();
    const pass = await printPass({ schema: 1, size: 'a4', barcode: 'qr' });
    const print = await mint(pass.id);
    const get = (q: string) =>
      kit.api(`/passes/${pass.id}/print/pdf${q}`, { headers: kit.auth.admin() });
    expect((await get('?face=back&turn=180')).status).toBe(200);
    const bucket = kit.env.BUCKET;
    expect(await bucket.head(pdfKey(kit.org.id, pass.id, print.id, 'staff'))).not.toBeNull();
    expect(
      await bucket.head(pdfKey(kit.org.id, pass.id, print.id, 'staff', 'back', 180)),
    ).toBeNull();
  });
});
