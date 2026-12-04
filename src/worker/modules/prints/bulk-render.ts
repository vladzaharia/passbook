/**
 * One PDF of a bulk job. Each ticket takes the per-pass path (`specPlan`, the scene pen) and, where
 * the engine refuses it, the same logged legacy drawing, so a bulk page and the per-pass page of one
 * pass draw the same. Tickets are laid out one by one and drawn together, so a shared image decodes once.
 */
import { PDFDocument } from 'pdf-lib';
import type { Scene, SceneItem } from '../../../passkit/print/scene.ts';
import type { BulkPrintFit, PrintFace } from '../../../shared/contracts/prints.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import type { Pass } from '../passes/repo-map.ts';
import { fitSummary } from './bulk-fit.ts';
import type { PartImage } from './bulk-parts.ts';
import { pixelsOf } from './bulk-parts.ts';
import type { PrintPageModel } from './page.ts';
import { type loadImages, logImageProblem } from './pdf-images.ts';
import type { ImageSource } from './pdf-images-types.ts';
import { renderPdf } from './pdf-render.ts';
import { pagesFor, renderScene } from './pdf-scene.ts';
import type { SceneDrawing } from './pdf-scene-code.ts';
import { sheetOf } from './pdf-service.ts';
import { scenePictures, specDesignOf, specPlan, specRefuser } from './pdf-spec.ts';
import { brandColours } from './pdf-spec-brand.ts';
import { doorSecrets } from './pdf-spec-secrets.ts';
import { claimBaseFor } from './pdf-spec-sheet.ts';

export type Ticket = {
  pass: Pass;
  model: Extract<PrintPageModel, { state: 'ready' }>;
  images: Awaited<ReturnType<typeof loadImages>>;
};

/** The images a ticket draws, by content id, as the budget counts them. */
export function imagesOfTicket({ images }: Ticket): PartImage[] {
  const out: PartImage[] = [];
  const add = (s: ImageSource | undefined, art: boolean, photo = false) =>
    s && out.push({ id: s.id, pixels: pixelsOf(s.bytes, art), photo });
  add(images.logo, false);
  add(images.art, true);
  add(images.photo, false, true);
  for (const s of Object.values(images.print ?? {})) add(s, true);
  return out;
}

export interface RenderedPart {
  bytes: Uint8Array;
  /** Pages each ticket drew, in order. */
  perTicket: number[];
  lossy: boolean;
  fit?: BulkPrintFit | undefined;
}

/** Gives each image ref of a ticket's scene its own name, so two tickets' `logo` stay two images. */
function scoped(items: SceneItem<SceneDrawing>[], n: number): SceneItem<SceneDrawing>[] {
  return items.map((item) =>
    item.type === 'image'
      ? { ...item, ref: `${n}:${item.ref}` }
      : item.type === 'clip' || item.type === 'group'
        ? ({
            ...item,
            items: scoped(item.items as SceneItem<SceneDrawing>[], n),
          } as SceneItem<SceneDrawing>)
        : item,
  );
}

type Drawn = { mono: boolean; scene: Scene<SceneDrawing>; sources: Map<string, ImageSource> };

/** What laying out a part's tickets produced: reused for each face of the part. */
export type PartPlan = (Drawn | null)[];

/** Lays out the tickets of one part (reads, brand, code): once per part, whatever faces it is drawn in. */
export async function planPart(
  ctx: ServiceContext,
  tickets: readonly Ticket[],
  zone: string,
): Promise<PartPlan> {
  const planned: (Drawn | null)[] = [];
  for (const { pass, model, images } of tickets) {
    const spec = specDesignOf(model.design);
    if (!spec) {
      planned.push(null);
      continue;
    }
    const brand = await brandColours(ctx, pass.orgId, model.design, model.content.colors);
    const claimBase = await claimBaseFor(ctx, pass, model.design, spec);
    const sheet = {
      ...sheetOf(model),
      mode: model.mode,
      images,
      secrets: await doorSecrets(ctx, pass),
      ...(brand ? { brand } : {}),
      ...(claimBase ? { claimBase } : {}),
    };
    const laid = specPlan(ctx, pass, spec, sheet, zone);
    planned.push('refused' in laid ? null : laid);
  }
  return planned;
}

/** The tickets of one part as a PDF: runs of one kind are drawn together, then joined in order. */
export async function renderPlanned(
  ctx: ServiceContext,
  tickets: readonly Ticket[],
  plan: PartPlan,
  face: PrintFace,
): Promise<RenderedPart> {
  let lossy = false;
  const onLossy = () => {
    lossy = true;
    ctx.log.warn('prints.pdf_lossy_text', { code: 'PRINT_PDF_TEXT_LOSSY' });
  };
  // A ticket with nothing on this face is drawn by the legacy path, as before.
  const planned = plan.map((d, i) => {
    const t = tickets[i];
    if (d && t && pagesFor(d.scene, face).length === 0) {
      const spec = specDesignOf(t.model.design);
      if (spec) specRefuser(ctx, t.pass, spec)(`no ${face} page`);
      return null;
    }
    return d;
  });
  const fit = fitSummary(
    tickets.map((t, i) => ({ passId: t.pass.id, fit: planned[i]?.scene.fit })),
  );
  const kindOf = (d: Drawn | null) => (d ? (d.mono ? 'mono' : 'colour') : 'legacy');
  const runs: { drawn: (Drawn | null)[]; from: number }[] = [];
  planned.forEach((d, i) => {
    const last = runs[runs.length - 1];
    if (last && kindOf(last.drawn[0] ?? null) === kindOf(d)) last.drawn.push(d);
    else runs.push({ drawn: [d], from: i });
  });
  const chunks: { bytes: Uint8Array; perTicket: number[] }[] = [];
  for (const run of runs) {
    const mine = tickets.slice(run.from, run.from + run.drawn.length);
    const first = run.drawn[0];
    if (!first) {
      const bytes = await renderPdf(
        mine.map((t) => ({ ...sheetOf(t.model), images: t.images })),
        { assets: ctx.env.ASSETS, onLossy, onImageError: logImageProblem(ctx), face },
      );
      const pages = (await PDFDocument.load(bytes, { updateMetadata: false })).getPageCount();
      chunks.push({ bytes, perTicket: mine.map(() => pages / mine.length) });
      continue;
    }
    const scenes = run.drawn as Drawn[];
    const sources = new Map<string, ImageSource>();
    const art = new Set<string>();
    const photos = new Set<string>();
    scenes.forEach((d, n) => {
      for (const [ref, src] of d.sources) {
        sources.set(`${n}:${ref}`, src);
        if (ref === 'art' || ref.startsWith('art:')) art.add(`${n}:${ref}`);
        if (ref === 'photo') photos.add(`${n}:${ref}`);
      }
    });
    const merged: Scene<SceneDrawing> = {
      pages: scenes.flatMap((d, n) =>
        d.scene.pages.map((p) => ({ ...p, items: scoped(p.items, n) })),
      ),
      lossy: scenes.some((d) => d.scene.lossy),
    };
    const size = mine[0]?.model.design.size;
    if (!size) throw new Error('A bulk part has no ticket.');
    const bytes = await renderScene(merged, {
      assets: ctx.env.ASSETS,
      face,
      mono: first.mono,
      onLossy,
      onMissingImage: (ref) =>
        ctx.log.warn('prints.pdf_image_missing', { code: 'PRINT_PDF_IMAGE_MISSING', ref }),
      pictures: scenePictures(ctx, [merged], sources, size, first.mono, photos, art),
    });
    chunks.push({ bytes, perTicket: scenes.map((d) => pagesFor(d.scene, face).length) });
  }
  const perTicket = chunks.flatMap((c) => c.perTicket);
  const [only] = chunks;
  if (chunks.length === 1 && only) return { bytes: only.bytes, perTicket, lossy, fit };
  const doc = await PDFDocument.create({ updateMetadata: false });
  for (const c of chunks)
    for (const page of await doc.copyPages(
      await PDFDocument.load(c.bytes, { updateMetadata: false }),
      Array.from({ length: c.perTicket.reduce((a, b) => a + b, 0) }, (_, i) => i),
    ))
      doc.addPage(page);
  return { bytes: await doc.save(), perTicket, lossy, fit };
}

/** The same pages with the tickets last to first (each ticket's own pages keep their order). */
export async function reverseTickets(bytes: Uint8Array, perTicket: number[]): Promise<Uint8Array> {
  const source = await PDFDocument.load(bytes, { updateMetadata: false });
  const doc = await PDFDocument.create({ updateMetadata: false });
  const starts = perTicket.map((_, i) => perTicket.slice(0, i).reduce((a, b) => a + b, 0));
  const order = perTicket
    .map((n, i) => Array.from({ length: n }, (_, k) => (starts[i] ?? 0) + k))
    .reverse()
    .flat();
  for (const page of await doc.copyPages(source, order)) doc.addPage(page);
  return doc.save();
}

/** One part in one face: plans and draws. A job drawing several faces of a part plans once and calls `renderPlanned`. */
export async function renderPart(
  ctx: ServiceContext,
  tickets: readonly Ticket[],
  options: { face: PrintFace; zone: string },
): Promise<RenderedPart> {
  return renderPlanned(ctx, tickets, await planPart(ctx, tickets, options.zone), options.face);
}
