import { PAPER_SPECS, type PaperSize } from '../../../passkit/template/paper-sizes.ts';
import type { JobOf } from '../../jobs/types.ts';
import { AppError } from '../../platform/errors.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { toDto } from '../operations/dto.ts';
import { progressOf } from '../operations/progress.ts';
import { rowById } from '../operations/repo.ts';
import { orgBrandOf } from '../orgs/brand.ts';
import { OrgActor } from '../orgs/org-actor.ts';
import { getPass } from '../passes/repo-read-pass.ts';
import { readOrgTimeZone } from '../scan/repo-org-clock.ts';
import { reissueStarterStill } from '../wallet-providers/wallet-reissue-starter.ts';
import { partFaces, partLabel, type StoredPart, splitByBudget } from './bulk-parts.ts';
import {
  imagesOfTicket,
  type PartPlan,
  planPart,
  renderPlanned,
  type Ticket,
} from './bulk-render.ts';
import { readStoredBulk, writeBulkStatus } from './bulk-status.ts';
import { printPageModel } from './page.ts';
import { type ImageCache, loadImages } from './pdf-images.ts';
import { specDesignOf } from './pdf-spec-design.ts';
import { bulkPartKey, putPdf } from './pdf-store.ts';
import { activePrintIds } from './repo.ts';

/** Raw image bytes one job keeps in memory at once, well under the isolate's 128 MB. */
const BULK_IMAGE_BYTES = 40_000_000;

/**
 * Renders the PDFs of a bulk Print: a part for each size (a card's fronts and backs apart), cut
 * where one PDF would pass the image budget. A pass whose print ended meanwhile is left out and
 * counted as skipped (a PDF made before such a void is removed by the drop hooks and sweep).
 */
export async function handlePrintsBulk(job: JobOf<'prints.bulk'>, ctx: ServiceContext) {
  const bucket = ctx.env.BUCKET;
  const stored = await readStoredBulk(bucket, job.orgId, job.jobId);
  if (stored?.state !== 'pending') return;
  const progress = progressOf(ctx, job.operationId, job.attempt ?? 1);
  // Whoever started the job must still hold the right; a missing operation row fails closed.
  if (job.operationId) {
    const row = await rowById(ctx.env.DB, job.operationId);
    const starter = row ? toDto(row).startedBy : { type: 'user' as const, id: null };
    const starterActor =
      starter.type === 'user' && starter.id ? OrgActor.unscoped(starter.id) : null;
    if (!(await reissueStarterStill(ctx, starter, job.orgId, starterActor))) {
      ctx.log.warn('prints.bulk_starter_revoked', {
        orgId: job.orgId,
        operationId: job.operationId,
        code: 'OPERATION_STARTER_REVOKED',
      });
      await writeBulkStatus(bucket, job.orgId, job.jobId, {
        ...stored,
        state: 'failed',
        count: 0,
        at: ctx.clock.now(),
      });
      await progress.fail(
        new AppError(
          'OPERATION_STARTER_REVOKED',
          403,
          'Whoever started this can no longer print. Start a new print.',
        ),
      );
      return;
    }
  }
  const pages = progress.step('pages');
  pages.total(job.passIds.length);
  const tickets: Ticket[] = [];
  // The budget cuts the parts, so loading takes every distinct image instead of stopping at the cap.
  const imageCache: ImageCache = new Map();
  // Raw bytes of the distinct images the tickets hold; past the budget a pass is skipped, not the isolate lost.
  const held = new Map<string, number>();
  let skipped = 0;
  const skip = (passId: string, code: string) => {
    skipped++;
    ctx.log.warn('prints.bulk_pass_skipped', {
      code: 'PRINT_BULK_PASS_SKIPPED',
      reason: code,
      passId,
    });
  };
  // One brand read for the whole job: every pass is this org's.
  const brand = await orgBrandOf(ctx, job.orgId);
  for (const [n, passId] of job.passIds.entries()) {
    await pages.count(n);
    const pass = await getPass(ctx.env.DB, passId, job.orgId);
    if (!pass) {
      skip(passId, 'PASS_NOT_FOUND');
      continue;
    }
    try {
      const model = await printPageModel(ctx, pass, 'staff', pass.brandId ? undefined : brand);
      if (model.state === 'ready') {
        const images = await loadImages(
          ctx,
          pass,
          model.files,
          imageCache,
          'staff',
          Boolean(specDesignOf(model.design)),
          Number.POSITIVE_INFINITY,
        );
        const own = [images.logo, images.art, images.photo, ...Object.values(images.print ?? {})];
        const fresh = new Map<string, number>();
        for (const i of own) if (i && !held.has(i.id)) fresh.set(i.id, i.bytes.length);
        const total = [...held.values(), ...fresh.values()].reduce((n, b) => n + b, 0);
        if (total > BULK_IMAGE_BYTES) {
          skip(passId, 'PRINT_BULK_IMAGES_LIMIT');
          continue;
        }
        for (const [id, n] of fresh) held.set(id, n);
        tickets.push({ pass, model, images });
      } else skip(passId, `PRINT_${model.state.toUpperCase()}`);
    } catch (error) {
      if (!(error instanceof AppError) || error.status >= 500) throw error;
      skip(passId, error.code);
    }
  }
  await pages.count(job.passIds.length);
  await pages.done();
  const done = { ...stored, skipped };
  if (tickets.length === 0) {
    await writeBulkStatus(bucket, job.orgId, job.jobId, {
      ...done,
      state: 'failed',
      count: 0,
      at: ctx.clock.now(),
    });
    await progress.fail(new AppError('PRINT_BULK_EMPTY', 422, 'No ticket could be printed.'));
    return;
  }
  const render = progress.step('render');
  const zone = await readOrgTimeZone(ctx.env.DB, job.orgId);
  const parts: StoredPart[] = [];
  let lossy = false;
  for (const group of groupsOf(tickets)) {
    const runs = splitByBudget(group.tickets, imagesOfTicket);
    // A card's fronts and backs share one layout per run.
    const plans = new Map<number, PartPlan>();
    for (const face of partFaces(job.face, group.faced)) {
      for (const [k, run] of runs.entries()) {
        const plan = plans.get(k) ?? (await planPart(ctx, run, zone));
        plans.set(k, plan);
        const drawn = await renderPlanned(ctx, run, plan, face);
        lossy ||= drawn.lossy;
        const part = parts.length + 1;
        await putPdf(bucket, bulkPartKey(job.orgId, job.jobId, part), drawn.bytes);
        parts.push({
          part,
          label: partLabel(group.size, face, { n: k + 1, of: runs.length }),
          size: group.size,
          face,
          count: run.length,
          pages: drawn.perTicket.reduce((a, b) => a + b, 0),
          perTicket: drawn.perTicket,
          ...(drawn.fit ? { fit: drawn.fit } : {}),
        });
      }
    }
  }
  await render.done();
  const save = progress.step('save');
  // A print voided while this rendered must not leave its code in a PDF the drop hooks never saw.
  const printIds = tickets.map((t) => t.model.printId);
  const active = await activePrintIds(ctx.env.DB, printIds);
  if (printIds.some((id) => !active.has(id))) {
    await Promise.all(parts.map((p) => bucket.delete(bulkPartKey(job.orgId, job.jobId, p.part))));
    ctx.log.warn('prints.bulk_voided_mid_render', { code: 'PRINT_BULK_VOIDED_MID_RENDER' });
    await writeBulkStatus(bucket, job.orgId, job.jobId, {
      ...done,
      state: 'failed',
      count: 0,
      at: ctx.clock.now(),
    });
    await progress.fail(new AppError('PRINT_BULK_VOIDED', 409, 'A ticket was voided.'));
    return;
  }
  await writeBulkStatus(bucket, job.orgId, job.jobId, {
    ...done,
    state: 'ready',
    count: tickets.length,
    engine: 'pdf-lib',
    lossy,
    parts,
    at: ctx.clock.now(),
  });
  await save.done();
  await progress.succeed({
    href: null,
    ids: {
      jobId: job.jobId,
      count: String(tickets.length),
      skipped: String(skipped),
      lossy: lossy ? '1' : '0',
      parts: String(parts.length),
    },
  });
  ctx.log.info('prints.bulk_done', {
    orgId: job.orgId,
    count: tickets.length,
    skipped,
    parts: parts.length,
  });
}

/** Tickets by size, in the order each size first appears; a card with no home sheet has faces. */
function groupsOf(tickets: Ticket[]) {
  const groups = new Map<string, { size: PaperSize; faced: boolean; tickets: Ticket[] }>();
  for (const t of tickets) {
    const { size, sheet } = t.model.design;
    const faced = PAPER_SPECS[size].layout === 'card' && !sheet;
    const key = `${size}:${faced}`;
    const group = groups.get(key) ?? { size, faced, tickets: [] };
    group.tickets.push(t);
    groups.set(key, group);
  }
  return [...groups.values()];
}
