import { batch, classifyD1Error } from '../../platform/db.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import type { Pass } from '../passes/repo-map.ts';
import { enqueueKioskLookupBackfill } from './jobs.ts';
import { keysOfPass } from './lookup-keys.ts';
import { templateHasLookupRoles } from './lookup-roles.ts';
import { replaceKeyStmts } from './repo-lookup.ts';

/**
 * Called once where a pass is written and once where it is updated or voided (`publishPass`): its Find me
 * keys are replaced in one batch, and an inactive pass is left with none. It never throws: the pass is
 * already saved. A failure is logged with a code and the org's keys are rebuilt by the backfill job.
 */
export async function indexKioskLookup(ctx: ServiceContext, pass: Pass): Promise<void> {
  try {
    const indexed = await templateHasLookupRoles(ctx.env.DB, pass.templateId, pass.templateVersion);
    const keys = !indexed
      ? []
      : await keysOfPass(ctx.env, {
          id: pass.id,
          orgId: pass.orgId,
          mode: pass.mode,
          status: pass.status,
          removedAt: pass.removedAt,
          holderEmail: pass.holderEmail,
          personalization: pass.personalization,
        });
    await batch(ctx.env.DB, replaceKeyStmts(ctx.env.DB, pass, keys));
  } catch (error) {
    const code = classifyD1Error(error, { triggers: true })?.kind ?? 'KIOSK_INDEX_ERROR';
    ctx.log.error('kiosk.lookup.index_failed', { orgId: pass.orgId, code });
    await enqueueKioskLookupBackfill(ctx, pass.orgId).catch(() =>
      ctx.log.error('kiosk.lookup.reindex_failed', {
        orgId: pass.orgId,
        code: 'KIOSK_REINDEX_QUEUE',
      }),
    );
  }
}
