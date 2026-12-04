import type { JobOf } from '../../jobs/types.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { deleteBulkOfPass, deletePassPdfs, deletePrintPdfs } from './pdf-store.ts';

async function deleteAll(
  ctx: ServiceContext,
  orgId: string,
  passId: string,
  printId?: string,
  upTo?: number,
) {
  // A combined PDF holds this pass's code too, so it goes with it.
  await deleteBulkOfPass(ctx.env.BUCKET, orgId, passId, upTo);
  if (printId) await deletePrintPdfs(ctx.env.BUCKET, orgId, passId, printId, upTo);
  else await deletePassPdfs(ctx.env.BUCKET, orgId, passId, upTo);
}

/**
 * Deletes a pass's PDFs (and any bulk PDF holding it) after a void, reprint, transfer or purge (one print, or all of the pass's).
 * Access already ended with the print row, so a failure is logged and queued for a retry; the daily sweep is the backstop.
 */
export async function dropPrintPdfs(
  ctx: ServiceContext,
  pass: { orgId: string; id: string },
  printId?: string,
): Promise<void> {
  const at = ctx.clock.now();
  try {
    await deleteAll(ctx, pass.orgId, pass.id, printId);
  } catch (error) {
    ctx.log.error('prints.pdf_delete_failed', { code: 'PRINT_PDF_DELETE_FAILED', error });
    try {
      await ctx.env.JOBS.send({
        kind: 'prints.pdf_drop',
        orgId: pass.orgId,
        passId: pass.id,
        ...(printId ? { printId } : {}),
        at,
      });
    } catch (queueError) {
      ctx.log.error('prints.pdf_delete_failed', {
        code: 'PRINT_PDF_DELETE_FAILED',
        error: queueError,
      });
    }
  }
}

/** The queue job: a failure rethrows, so the queue retries. */
export async function handlePdfDrop(
  job: JobOf<'prints.pdf_drop'>,
  ctx: ServiceContext,
): Promise<void> {
  // A print made after the void is not this job's: only what was stored by then goes.
  await deleteAll(ctx, job.orgId, job.passId, job.printId, job.at);
}
