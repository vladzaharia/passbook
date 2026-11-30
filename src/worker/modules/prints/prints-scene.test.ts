import { PDFDocument } from 'pdf-lib';
import { describe, expect, it, vi } from 'vitest';
import { pdfText } from './pdf-read.ts';
import { renderSpecPdf, specDesignOf } from './pdf-spec.ts';
import { pdfKey } from './pdf-store.ts';
import { pdfKit } from './pdf-test-fixtures.ts';
import { NAME, opts, paper, pass, sheet, stub } from './prints-scene-fixtures.ts';

vi.mock('../../../generated/print-designs.ts', async (original) => {
  const real = await original<typeof import('../../../generated/print-designs.ts')>();
  const { SIGNATURE } = await import('../../../passkit/print/layout-fixtures.ts');
  const { drawable } = await import('./prints-scene-design.ts');
  return { ...real, PRINT_DESIGNS: [drawable(SIGNATURE)] };
});

const bytesOf = (r: Awaited<ReturnType<typeof renderSpecPdf>>): Uint8Array => {
  if (!(r instanceof Uint8Array)) throw new Error(`refused: ${r.refused}`);
  return r;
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
    const bytes = bytesOf(
      await renderSpecPdf(ctx, pass, specDesignOf(paper())!, sheet('Night Two'), opts),
    );
    expect((await PDFDocument.load(bytes)).getPageCount()).toBe(2);
    expect(await pdfText(bytes)).toContain('Night Two');
    expect(warn).not.toHaveBeenCalled();
  });

  it('turns faces and the solo frame through the scene', async () => {
    const { ctx } = stub();
    const spec = specDesignOf(paper())!;
    const front = bytesOf(
      await renderSpecPdf(ctx, pass, spec, sheet('Night Two'), { ...opts, face: 'front' }),
    );
    expect((await PDFDocument.load(front)).getPageCount()).toBe(1);
    const solo = bytesOf(
      await renderSpecPdf(
        ctx,
        pass,
        spec,
        sheet('Night Two', { design: paper({ faces: 'front' }) }),
        opts,
      ),
    );
    expect((await PDFDocument.load(solo)).getPageCount()).toBe(1);
  });

  it('turns the back page half a turn at turn=180 through the scene', async () => {
    const { ctx } = stub();
    const spec = specDesignOf(paper())!;
    const back = bytesOf(
      await renderSpecPdf(ctx, pass, spec, sheet('x'), { ...opts, face: 'back', turn: 180 }),
    );
    const upright = bytesOf(
      await renderSpecPdf(ctx, pass, spec, sheet('x'), { ...opts, face: 'back', turn: 0 }),
    );
    const { readPdf } = await import('./pdf-read.ts');
    expect((await readPdf(back))[0]?.content).toMatch(/-1 0 0 -1 /);
    expect((await readPdf(upright))[0]?.content).not.toMatch(/-1 0 0 -1 /);
  });

  it('keeps a guarded-out value off the page', async () => {
    const { ctx } = stub();
    const bytes = bytesOf(
      await renderSpecPdf(ctx, pass, specDesignOf(paper())!, sheet('SCAN-9F3K-77Q'), opts),
    );
    expect(await pdfText(bytes)).not.toContain('9F3K');
  });

  it('refuses with a logged code, the error class and the org, never the message', async () => {
    const { ctx, warn } = stub();
    const spec = specDesignOf(paper())!;
    // The solo frame has no back page.
    const none = await renderSpecPdf(
      ctx,
      pass,
      spec,
      sheet('Ada Lovelace', { design: paper({ faces: 'front' }) }),
      { ...opts, face: 'back' },
    );
    expect(none).toEqual({ refused: 'engine', engineFailure: true });
    const test = await renderSpecPdf(ctx, pass, spec, sheet('x', { mode: 'test' }), opts);
    expect(test).toEqual({ refused: 'test-mark', engineFailure: false });
    const home = await renderSpecPdf(
      ctx,
      pass,
      spec,
      sheet('x', { design: paper({ sheet: 'a4' }) }),
      opts,
    );
    expect(home).toEqual({ refused: 'sheet', engineFailure: false });
    expect(warn.mock.calls.map((c) => [c[1].code, c[1].reason])).toEqual([
      ['PRINT_SPEC_FALLBACK', 'engine'],
      ['PRINT_SPEC_FALLBACK', 'test-mark'],
      ['PRINT_SPEC_FALLBACK', 'sheet'],
    ]);
    const logged = JSON.stringify(warn.mock.calls);
    expect(warn.mock.calls[0]?.[1]).toMatchObject({ orgId: 'o1', errorClass: expect.any(String) });
    expect(logged).not.toContain('error"');
    expect(logged).not.toContain('Ada Lovelace');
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
