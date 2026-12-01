import { batch, classifyD1Error } from '../../platform/db.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import type { Pass } from '../passes/repo-map.ts';
import { enqueueKioskLookupBackfill } from './jobs.ts';
import { keysOfPass } from './lookup-keys.ts';
import { inputsHaveLookupRoles, templateHasLookupRoles } from './lookup-roles.ts';
import { replaceKeyStmts } from './repo-lookup.ts';

/**
 * Called once where a pass is written and once where it is updated or voided (`publishPass`): its Find me
 * keys are replaced in one batch, and an inactive pass is left with none. It never throws: the pass is
 * already saved. A failure is logged with a code and the org's keys are rebuilt by the backfill job.
 */
export async function indexKioskLookup(
  ctx: ServiceContext,
  pass: Pass,
  /** A publish that has the manifest and the pass as it was in hand: no template read, and no write when its keys did not move. */
  known?: { inputs: Parameters<typeof inputsHaveLookupRoles>[0]; before: Pass | null },
): Promise<void> {
  try {
    const indexed = known
      ? inputsHaveLookupRoles(known.inputs)
      : await templateHasLookupRoles(ctx.env.DB, pass.templateId, pass.templateVersion);
    const keysOf = (p: Pass) =>
      indexed
        ? keysOfPass(ctx.env, {
            id: p.id,
            orgId: p.orgId,
            mode: p.mode,
            status: p.status,
            removedAt: p.removedAt,
            holderEmail: p.holderEmail,
            personalization: p.personalization,
          })
        : Promise.resolve([]);
    const keys = await keysOf(pass);
    const before = known?.before;
    if (
      before &&
      before.templateVersion === pass.templateVersion &&
      JSON.stringify(await keysOf(before)) === JSON.stringify(keys)
    )
      return;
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
