import type { JobOf } from '../../jobs/types.ts';
import { batch } from '../../platform/db.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { keysOfPass } from './lookup-keys.ts';
import { templateHasLookupRoles } from './lookup-roles.ts';
import { passPageAfter, replaceKeyStmts } from './repo-lookup.ts';

const PAGE = 100;

/**
 * Starts the backfill of an org's Find me keys: when a kiosk is first enabled, and after a key rotation.
 * @public Called by the kiosk enable path (K4), not yet wired.
 */
export async function enqueueKioskLookupBackfill(
  ctx: ServiceContext,
  orgId: string,
): Promise<void> {
  await ctx.env.JOBS.send({ kind: 'kiosk.lookup_backfill', orgId, after: '' });
}

/** One page of passes re-keyed, then the next page queued: no job runs long. */
export async function handleKioskLookupBackfill(
  job: JobOf<'kiosk.lookup_backfill'>,
  ctx: ServiceContext,
): Promise<void> {
  const page = await passPageAfter(ctx.env.DB, job.orgId, job.after, PAGE);
  const seen = new Map<string, boolean>();
  for (const pass of page) {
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
      replaceKeyStmts(ctx.env.DB, { id: pass.id, orgId: job.orgId, mode: pass.mode }, keys),
    );
  }
  const last = page.at(-1);
  if (last && page.length === PAGE)
    await ctx.env.JOBS.send({ kind: 'kiosk.lookup_backfill', orgId: job.orgId, after: last.id });
}
