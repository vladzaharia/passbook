import type { JobOf } from '../../jobs/types.ts';
import { batch, classifyD1Error } from '../../platform/db.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { keysOfPass } from './lookup-keys.ts';
import { templateHasLookupRoles } from './lookup-roles.ts';
import { passPageAfter, passRowById, replaceKeyStmts } from './repo-lookup.ts';

const PAGE = 100;

/**
 * Starts the backfill of an org's Find me keys: when a kiosk is first enabled, and after a key rotation.
 * With `passId` only that pass is re-keyed.
 * @public Called by the kiosk enable path (K4), not yet wired.
 */
export async function enqueueKioskLookupBackfill(
  ctx: ServiceContext,
  orgId: string,
  passId?: string,
): Promise<void> {
  await ctx.env.JOBS.send({
    kind: 'kiosk.lookup_backfill',
    orgId,
    after: '',
    ...(passId ? { passId } : {}),
  });
}

/** One page of passes re-keyed, then the next page queued: no job runs long. */
export async function handleKioskLookupBackfill(
  job: JobOf<'kiosk.lookup_backfill'>,
  ctx: ServiceContext,
): Promise<void> {
  const page = job.passId
    ? await passRowById(ctx.env.DB, job.orgId, job.passId)
    : await passPageAfter(ctx.env.DB, job.orgId, job.after, PAGE);
  const seen = new Map<string, boolean>();
  for (const pass of page) {
    try {
      const indexed = await templateHasLookupRoles(
        ctx.env.DB,
        pass.templateId,
        pass.templateVersion,
        seen,
      );
      const keys = !indexed
        ? []
        : await keysOfPass(ctx.env, {
            id: pass.id,
            orgId: job.orgId,
            mode: pass.mode,
            status: pass.status,
            removedAt: pass.removedAt,
            holderEmail: pass.holderEmail,
            personalization: pass.personalization,
          });
      await batch(
        ctx.env.DB,
        replaceKeyStmts(
          ctx.env.DB,
          { id: pass.id, orgId: job.orgId, mode: pass.mode },
          keys,
          pass.rowVersion,
        ),
      );
      // A moved version means the guard may have skipped the writes: re-key this pass from a fresh read.
      const [fresh] = await passRowById(ctx.env.DB, job.orgId, pass.id);
      if (fresh?.rowVersion !== pass.rowVersion)
        await enqueueKioskLookupBackfill(ctx, job.orgId, pass.id);
    } catch (error) {
      ctx.log.error('kiosk.lookup.backfill_pass_failed', {
        orgId: job.orgId,
        code: classifyD1Error(error, { triggers: true })?.kind ?? 'KIOSK_BACKFILL_PASS',
      });
      // A one-pass job is the repair for that pass: fail it so the queue retries.
      if (job.passId) throw error;
    }
  }
  if (job.passId) return;
  const last = page.at(-1);
  if (last && page.length === PAGE)
    await ctx.env.JOBS.send({ kind: 'kiosk.lookup_backfill', orgId: job.orgId, after: last.id });
}
