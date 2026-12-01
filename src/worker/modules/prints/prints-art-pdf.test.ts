import { PDFDocument, PDFName, PDFRawStream } from 'pdf-lib';
import { describe, expect, it, vi } from 'vitest';
import { jobCtxOf } from '../delivery/delivery-test-fixtures.ts';
import { handlePrintsBulk } from './jobs.ts';
import { imageIds, loadImages } from './pdf-images.ts';
import { makePng } from './pdf-png-fixtures.ts';
import { pdfKit } from './pdf-test-fixtures.ts';

vi.mock('../../../generated/print-designs.ts', async (original) => {
  const real = await original<typeof import('../../../generated/print-designs.ts')>();
  const { EVERY } = await import('../../../passkit/print/layout-fixtures.ts');
  const { drawable } = await import('./prints-scene-design.ts');
  return { ...real, PRINT_DESIGNS: [drawable(EVERY)] };
});

const card = {
  schema: 1,
  size: 'cr80',
  barcode: 'qr',
  design: 'fixture-every',
  art: { front: 'print-front' },
};
const FRONT = { 'print-front.png': makePng({ width: 400, height: 200 }) };
const FILES = { print: { 'print-front': 'print-front.png' } };
/** Image XObjects in the PDF: what the engine embedded. */
async function pictures(bytes: Uint8Array): Promise<number> {
  const doc = await PDFDocument.load(bytes, { updateMetadata: false });
  return doc.context
    .enumerateIndirectObjects()
    .filter(
      ([, o]) =>
        o instanceof PDFRawStream && o.dict.get(PDFName.of('Subtype')) === PDFName.of('Image'),
    ).length;
}

async function pdfOf(k: Awaited<ReturnType<typeof pdfKit>>, id: string) {
  await k.mint(id);
  const res = await k.kit.api(`/passes/${id}/print/pdf?face=front`, {
    headers: k.kit.auth.admin(),
  });
  expect(res.status).toBe(200);
  return new Uint8Array(await res.arrayBuffer());
}

describe('print art in the PDF', () => {
  it('draws the template print art in the per-pass PDF, loaded by the real loader', async () => {
    const k = await pdfKit();
    const plain = await k.printPass(card);
    const art = await k.printPass(card, 'b@example.com', FRONT);
    const withArt = await pictures(await pdfOf(k, art.id));
    expect(withArt).toBeGreaterThan(await pictures(await pdfOf(k, plain.id)));
  });

  it('draws it in a bulk part too', async () => {
    const k = await pdfKit();
    const art = await k.printPass(card, 'b@example.com', FRONT);
    const res = await k.api('POST', '/passes/bulk-print', {
      ids: [art.id],
      orgId: k.kit.org.id,
      face: 'front',
    });
    const { jobId } = (await res.json()) as { jobId: string };
    const sent = (k.kit.queue.sent as { kind: string; jobId: string }[]).find(
      (m) => m.kind === 'prints.bulk' && m.jobId === jobId,
    );
    await handlePrintsBulk(sent as never, jobCtxOf(k.kit));
    const part = await k.api(
      'GET',
      `/passes/bulk-print/${jobId}/pdf?orgId=${k.kit.org.id}&part=1&order=same`,
    );
    expect(await pictures(new Uint8Array(await part.arrayBuffer()))).toBeGreaterThan(0);
  });

  it('never loads art another template or org holds, nor a non-print file', async () => {
    const k = await pdfKit();
    await k.printPass(card, 'a@example.com', FRONT);
    const bare = await k.printPass(card, 'b@example.com');
    const pass = bare;
    const ctx = jobCtxOf(k.kit);
    expect(
      (await loadImages(ctx, pass, { print: FILES.print }, new Map(), 'staff', true)).print,
    ).toBeUndefined();
    expect(
      (
        await loadImages(
          ctx,
          pass,
          { print: { 'print-front': 'icon.png' } },
          new Map(),
          'staff',
          true,
        )
      ).print,
    ).toBeUndefined();
    expect((await imageIds(ctx, pass, FILES, 'staff', true)).print).toEqual({
      'print-front': 'missing',
    });
    const foreign = { ...pass, orgId: 'other-org' };
    expect((await loadImages(ctx, foreign, FILES, new Map(), 'staff', true)).print).toBeUndefined();
  });
});
