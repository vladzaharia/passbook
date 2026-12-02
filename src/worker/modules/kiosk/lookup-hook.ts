import { batch, classifyD1Error, run } from '../../platform/db.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import type { Pass } from '../passes/repo-map.ts';
import { enqueueKioskLookupBackfill } from './jobs.ts';
import { keysOfPass } from './lookup-keys.ts';
import { inputsHaveLookupRoles, templateHasLookupRoles } from './lookup-roles.ts';
import { replaceKeyStmts } from './repo-lookup.ts';

/**
 * Called once where a pass is written and once where it is updated or voided (`publishPass`): its Find me
 * keys are replaced in one batch, and an inactive pass is left with none. It never throws: the pass is
 * already saved. A failure is logged with a code and that pass is re-keyed by a one-pass job.
 */
export async function indexKioskLookup(
  ctx: ServiceContext,
  pass: Pass,
  /**
   * A publish that has the manifest and the pass's stored key rows (read in the attempt that committed) in
   * hand: no template read, and no write when the rows already equal the new set.
   */
  known?: { inputs: Parameters<typeof inputsHaveLookupRoles>[0]; stored: readonly string[] },
): Promise<void> {
  try {
    const indexed = known
      ? inputsHaveLookupRoles(known.inputs)
      : await templateHasLookupRoles(ctx.env.DB, pass.templateId, pass.templateVersion);
    const keys = indexed
      ? await keysOfPass(ctx.env, {
          id: pass.id,
          orgId: pass.orgId,
          mode: pass.mode,
          status: pass.status,
          removedAt: pass.removedAt,
          holderEmail: pass.holderEmail,
          personalization: pass.personalization,
        })
      : [];
    const wanted = keys.map((k) => `${k.kind}:${k.key}`).sort();
    if (known && JSON.stringify([...known.stored].sort()) === JSON.stringify(wanted)) return;
    await batch(ctx.env.DB, replaceKeyStmts(ctx.env.DB, pass, keys));
  } catch (error) {
    const code = classifyD1Error(error, { triggers: true })?.kind ?? 'KIOSK_INDEX_ERROR';
    ctx.log.error('kiosk.lookup.index_failed', { orgId: pass.orgId, code });
    await enqueueKioskLookupBackfill(ctx, pass.orgId, pass.id).catch(() =>
      ctx.log.error('kiosk.lookup.reindex_failed', {
        orgId: pass.orgId,
        code: 'KIOSK_REINDEX_QUEUE',
      }),
    );
  }
}

/** A deleted pass keeps no Find me keys, whatever its earlier voiding left behind. Never throws: the delete is saved. */
export async function dropKioskLookupKeys(
  ctx: ServiceContext,
  orgId: string,
  passId: string,
): Promise<void> {
  try {
    await run(ctx.env.DB, 'DELETE FROM scan_kiosk_lookup_keys WHERE pass_id = ?', [passId]);
  } catch (error) {
    ctx.log.error('kiosk.lookup.drop_failed', {
      orgId,
      code: classifyD1Error(error, { triggers: true })?.kind ?? 'KIOSK_DROP_ERROR',
    });
  }
}
