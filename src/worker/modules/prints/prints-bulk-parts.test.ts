import { describe, expect, it, vi } from 'vitest';
import { jobCtxOf } from '../delivery/delivery-test-fixtures.ts';
import { type PartImage, partFaces, partLabel, pixelsOf, splitByBudget } from './bulk-parts.ts';
import * as render from './bulk-render.ts';
import { handlePrintsBulk } from './jobs.ts';
import { readPdf } from './pdf-read.ts';
import { readTextPositions } from './pdf-read-pos.ts';
import { bulkKey, bulkPartKey, deleteBulkOfPass } from './pdf-store.ts';
import { pdfKit } from './pdf-test-fixtures.ts';
import { NAME } from './prints-scene-fixtures.ts';

vi.mock('../../../generated/print-designs.ts', async (original) => {
  const real = await original<typeof import('../../../generated/print-designs.ts')>();
  const { SIGNATURE } = await import('../../../passkit/print/layout-fixtures.ts');
  const { drawable } = await import('./prints-scene-design.ts');
  return { ...real, PRINT_DESIGNS: [drawable(SIGNATURE)] };
});

type Kit = Awaited<ReturnType<typeof pdfKit>>;
type Part = { part: number; label: string; face: string; count: number; pages: number };

async function runJob(k: Kit, ids: string[], face?: string) {
  const res = await k.api('POST', '/passes/bulk-print', {
    ids,
    orgId: k.kit.org.id,
    ...(face ? { face } : {}),
  });
  const started = (await res.json()) as { jobId: string };
  const sent = (k.kit.queue.sent as { kind: string; jobId: string }[]).filter(
    (m) => m.kind === 'prints.bulk' && m.jobId === started.jobId,
  );
  await handlePrintsBulk(sent[0] as never, jobCtxOf(k.kit));
  const status = (await (
    await k.api('GET', `/passes/bulk-print/${started.jobId}?orgId=${k.kit.org.id}`)
  ).json()) as { state: string; parts: Part[] };
  const pdf = async (part: number | null, order = 'same') =>
    new Uint8Array(
      await (
        await k.api(
          'GET',
          `/passes/bulk-print/${started.jobId}/pdf?orgId=${k.kit.org.id}${part === null ? '' : `&part=${part}`}&order=${order}`,
        )
      ).arrayBuffer(),
    );
  return { ...started, status, pdf };
}

const card = { schema: 1, size: 'cr80', barcode: 'qr', design: NAME };

describe('bulk parts', () => {
  it('splits a card job into fronts and backs, one page per pass in each', async () => {
    const k = await pdfKit();
    const a = await k.printPass(card);
    const b = await k.printPass(card, 'b@example.com');
    const job = await runJob(k, [a.id, b.id]);
    expect(job.status.state).toBe('ready');
    expect(job.status.parts.map((p) => [p.part, p.face, p.count, p.pages])).toEqual([
      [1, 'front', 2, 2],
      [2, 'back', 2, 2],
    ]);
    expect(job.status.parts.map((p) => p.label)).toEqual([
      expect.stringMatching(/· fronts$/),
      expect.stringMatching(/· backs$/),
    ]);
    for (const p of [1, 2]) expect(await readPdf(await job.pdf(p))).toHaveLength(2);
  });

  it('lays a card job out once for both faces', async () => {
    const k = await pdfKit();
    const a = await k.printPass(card);
    const plan = vi.spyOn(render, 'planPart');
    const job = await runJob(k, [a.id]);
    const calls = plan.mock.calls.length;
    plan.mockRestore();
    expect(job.status.parts.map((p) => p.face)).toEqual(['front', 'back']);
    expect(calls).toBe(1);
  });

  it('gives one part for front only or back only', async () => {
    const k = await pdfKit();
    const a = await k.printPass(card);
    for (const face of ['front', 'back']) {
      const job = await runJob(k, [a.id], face);
      expect(job.status.parts.map((p) => p.face)).toEqual([face]);
    }
  });

  it('ignores face on a paper size', async () => {
    const k = await pdfKit();
    const a = await k.printPass();
    const job = await runJob(k, [a.id], 'back');
    expect(job.status.parts.map((p) => p.face)).toEqual(['all']);
    expect(job.status.parts[0]?.label).not.toMatch(/fronts|backs/);
  });

  it('turns whole tickets for order=reverse', async () => {
    const k = await pdfKit();
    const a = await k.printPass(card);
    const b = await k.printPass(card, 'b@example.com');
    const job = await runJob(k, [a.id, b.id], 'front');
    const same = await readTextPositions(await job.pdf(1));
    const back = await readTextPositions(await job.pdf(1, 'reverse'));
    expect(back).toHaveLength(2);
    expect(back[0]).toEqual(same[1]);
    expect(back[1]).toEqual(same[0]);
  });

  it('draws a bulk page and the per-pass page of one pass the same', async () => {
    const k = await pdfKit();
    const a = await k.printPass(card);
    const job = await runJob(k, [a.id], 'front');
    const bulk = await readTextPositions(await job.pdf(1));
    const single = await k.kit.api(`/passes/${a.id}/print/pdf?face=front`, {
      headers: k.kit.auth.admin(),
    });
    const one = await readTextPositions(new Uint8Array(await single.arrayBuffer()));
    expect(bulk[0]?.length).toBeGreaterThan(0);
    expect(bulk[0]).toEqual(one[0]);
  });

  it('draws a design the engine refuses through the legacy path', async () => {
    const k = await pdfKit();
    const a = await k.printPass({ ...card, design: 'No such design' });
    const job = await runJob(k, [a.id], 'all');
    expect(job.status.state).toBe('ready');
    expect(job.status.parts.map((p) => p.face)).toEqual(['front', 'back']);
    expect(await readPdf(await job.pdf(1))).toHaveLength(1);
  });

  it('draws through the engine, and logs a fallback when the design refuses a setting', async () => {
    const k = await pdfKit();
    const warn = vi.spyOn(k.kit.ctx.log, 'warn');
    const a = await k.printPass(card);
    const spec = await runJob(k, [a.id], 'front');
    const codes = () => warn.mock.calls.map((c) => (c[1] as { code?: string } | undefined)?.code);
    expect(codes()).not.toContain('PRINT_SPEC_FALLBACK');
    const engine = await readTextPositions(await spec.pdf(1));
    warn.mockClear();
    const b = await k.printPass({ ...card, punch: true }, 'b@example.com');
    const legacy = await runJob(k, [b.id], 'front');
    expect(codes()).toContain('PRINT_SPEC_FALLBACK');
    expect(legacy.status.state).toBe('ready');
    expect(await readTextPositions(await legacy.pdf(1))).not.toEqual(engine);
  });

  it('returns every part in one PDF when no part is asked for', async () => {
    const k = await pdfKit();
    const a = await k.printPass(card);
    const b = await k.printPass(card, 'b@example.com');
    const job = await runJob(k, [a.id, b.id], 'all');
    expect(await readPdf(await job.pdf(null))).toHaveLength(4);
    expect(await readPdf(await job.pdf(null, 'reverse'))).toHaveLength(4);
  });

  it('keeps every part under the job prefix and clears them on delete', async () => {
    const k = await pdfKit();
    const a = await k.printPass(card);
    const job = await runJob(k, [a.id]);
    const { BUCKET } = k.kit.env;
    for (const p of [1, 2])
      expect(await BUCKET.head(bulkPartKey(k.kit.org.id, job.jobId, p))).not.toBeNull();
    await deleteBulkOfPass(BUCKET, k.kit.org.id, a.id);
    for (const p of [1, 2])
      expect(await BUCKET.head(bulkPartKey(k.kit.org.id, job.jobId, p))).toBeNull();
    expect(await BUCKET.head(bulkKey(k.kit.org.id, job.jobId))).not.toBeNull();
  });
});

const img = (id: string, pixels = 1000, photo = false): PartImage => ({ id, pixels, photo });

describe('splitByBudget', () => {
  it('cuts after 12 distinct images and counts a shared one once', () => {
    const items = Array.from({ length: 14 }, (_, i) => i);
    const runs = splitByBudget(items, (i) => [img(`u${i}`)]);
    expect(runs.map((r) => r.length)).toEqual([12, 2]);
    const shared = splitByBudget(items, () => [img('same')]);
    expect(shared).toHaveLength(1);
  });

  it('cuts at the pixel budget and keeps a heavy ticket alone', () => {
    const runs = splitByBudget([0, 1, 2], () => [img(`${Math.random()}`, 20_000_000)]);
    expect(runs.map((r) => r.length)).toEqual([1, 1, 1]);
  });

  it('does not count photos against the distinct cap', () => {
    const items = Array.from({ length: 20 }, (_, i) => i);
    expect(splitByBudget(items, (i) => [img(`p${i}`, 10, true)])).toHaveLength(1);
  });
});

describe('pixelsOf', () => {
  const png = (w: number, h: number) => {
    const b = new Uint8Array(24);
    const v = new DataView(b.buffer);
    v.setUint32(16, w);
    v.setUint32(20, h);
    return b;
  };

  it('caps a photo where it decodes, at 2 MP, and print art at 4 MP', () => {
    expect(pixelsOf(png(3000, 3000), false)).toBe(2_000_000);
    expect(pixelsOf(png(3000, 3000), true)).toBe(4_000_000);
    expect(pixelsOf(png(100, 100), false)).toBe(10_000);
    const photo = { id: 'ph', bytes: png(3000, 3000) };
    const [counted] = render.imagesOfTicket({ images: { photo } } as never);
    expect(counted).toMatchObject({ pixels: 2_000_000, photo: true });
  });
});

describe('part names', () => {
  it('names faces, sizes and cuts', () => {
    expect(partFaces('all', true)).toEqual(['front', 'back']);
    expect(partFaces('back', true)).toEqual(['back']);
    expect(partFaces('back', false)).toEqual(['all']);
    expect(partLabel('cr80', 'front')).toMatch(/· fronts$/);
    expect(partLabel('cr80', 'front', { n: 2, of: 3 })).toMatch(/· 2 of 3$/);
  });
});
