import { PRINT_ENGINE_VERSION } from '../../../passkit/print/version.ts';
import { PAPER_SPECS } from '../../../passkit/template/paper-sizes.ts';
import type { PrintFace, PrintTurn } from '../../../shared/contracts/prints.ts';
import { baseUrl } from '../../platform/env.ts';
import { NotFoundError } from '../../platform/errors.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import type { Pass } from '../passes/repo-map.ts';
import { readOrgTimeZone } from '../scan/repo-org-clock.ts';
import { claimsEnabled } from './claims-switch.ts';
import { type PrintAudience, type PrintPageModel, printPageModel } from './page.ts';
import { pdfFingerprint } from './pdf-cache.ts';
import { imageIds, loadImages, logImageProblem } from './pdf-images.ts';
import { type PrintSheet, renderPdf } from './pdf-render.ts';
import { designHash, renderSpecPdf, specDesignOf } from './pdf-spec.ts';
import { brandColours } from './pdf-spec-brand.ts';
import { doorSecrets } from './pdf-spec-secrets.ts';
import { cachedPdf, pdfKey, putPdf } from './pdf-store.ts';
import { type PrintWriter, writeRefresh } from './repo-write.ts';

export const PDF_HEADERS = {
  'content-type': 'application/pdf',
  'cache-control': 'private, no-store',
  'content-disposition': 'attachment; filename="ticket.pdf"',
  'referrer-policy': 'no-referrer',
  'x-content-type-options': 'nosniff',
  'x-robots-tag': 'noindex, nofollow',
};

type Ready = Extract<PrintPageModel, { state: 'ready' }>;

/** The sheet a ready print draws, without its images. */
export const sheetOf = (model: Ready): PrintSheet => ({
  design: model.design,
  content: model.content,
  code: model.code,
  mode: model.mode,
  mark: model.mark,
  issued: { generation: model.generation, at: new Date(model.printedAt).toISOString() },
});

/**
 * The PDF of the pass's active print. The model read is the authorization: it needs paper on for
 * the pass, an active print and, for a holder, the template's `holder` flag; the caller has already
 * proved the link or the org. A hit returns the R2 copy drawn from this pass version and these inputs.
 */
export async function ticketPdf(
  ctx: ServiceContext,
  pass: Pass,
  audience: PrintAudience,
  writer: PrintWriter,
  options: { face?: PrintFace; turn?: PrintTurn } = {},
): Promise<Uint8Array | ReadableStream> {
  const model = await printPageModel(ctx, pass, audience);
  if (model.state !== 'ready') throw new NotFoundError('No active print.', 'PRINT_NOT_FOUND');
  // Face and turn only change a card's own pages; any other drawing is one PDF, so one cache entry.
  const faced = PAPER_SPECS[model.design.size].layout === 'card' && !model.design.sheet;
  const face = faced ? (options.face ?? 'all') : 'all';
  const turn = faced ? (options.turn ?? 0) : 0;
  await writeRefresh(ctx, writer, pass.id, model.printId, pass.version, model.paperHash);
  const spec = specDesignOf(model.design);
  const hash = spec ? await designHash(spec) : undefined;
  const named = spec && hash ? { id: spec.id, version: hash.slice(0, 8) } : undefined;
  const zone = spec ? await readOrgTimeZone(ctx.env.DB, pass.orgId) : '';
  const key = pdfKey(pass.orgId, pass.id, model.printId, audience, face, turn, named);
  const brand = spec
    ? await brandColours(ctx, pass.orgId, model.design, model.content.colors)
    : undefined;
  const claimBase =
    spec && model.design.add === true && model.design.holder && (await claimsEnabled(ctx))
      ? baseUrl(ctx.env)
      : undefined;
  const fingerprint = await pdfFingerprint({
    claimBase,
    sheet: sheetOf(model),
    images: await imageIds(ctx, pass, model.files, audience, Boolean(spec)),
    brand,
    template: [pass.templateId, pass.templateVersion],
    face,
    turn,
    spec: spec && hash ? { id: spec.id, hash, zone, engine: PRINT_ENGINE_VERSION } : undefined,
  });
  const hit = await cachedPdf(ctx.env.BUCKET, key, pass.version, fingerprint);
  if (hit) return hit.body;
  const images = await loadImages(ctx, pass, model.files, undefined, audience, Boolean(spec));
  const drawn = spec
    ? await renderSpecPdf(
        ctx,
        pass,
        spec,
        {
          ...sheetOf(model),
          images,
          secrets: await doorSecrets(ctx, pass),
          ...(brand ? { brand } : {}),
          ...(claimBase ? { claimBase } : {}),
        },
        { assets: ctx.env.ASSETS, zone, face, turn },
      )
    : undefined;
  if (drawn instanceof Uint8Array) {
    await putPdf(ctx.env.BUCKET, key, drawn, { passVersion: pass.version, fingerprint });
    return drawn;
  }
  const bytes = await renderLegacy(ctx, model, images, face, turn);
  // An engine failure may pass on a retry: only a settled refusal keeps the legacy copy.
  if (!drawn?.engineFailure)
    await putPdf(ctx.env.BUCKET, key, bytes, { passVersion: pass.version, fingerprint });
  return bytes;
}

async function renderLegacy(
  ctx: ServiceContext,
  model: Ready,
  images: Awaited<ReturnType<typeof loadImages>>,
  face: PrintFace,
  turn: PrintTurn,
): Promise<Uint8Array> {
  return renderPdf([{ ...sheetOf(model), images }], {
    assets: ctx.env.ASSETS,
    onLossy: () => ctx.log.warn('prints.pdf_lossy_text', { code: 'PRINT_PDF_TEXT_LOSSY' }),
    onImageError: logImageProblem(ctx),
    face,
    turn,
  });
}
