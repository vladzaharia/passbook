import { batch, classifyD1Error } from '../../platform/db.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import type { Pass } from '../passes/repo-map.ts';
import { keysOfPass } from './lookup-keys.ts';
import { replaceKeyStmts } from './repo-lookup.ts';

/**
 * Called once where a pass is written and once where it is updated or voided (`publishPass`): its Find me
 * keys are replaced in one batch, and an inactive pass is left with none. A pass that vanished mid-write
 * is logged; the backfill job repairs the rest.
 */
export async function indexKioskLookup(ctx: ServiceContext, pass: Pass): Promise<void> {
  const keys = await keysOfPass(ctx.env, {
    id: pass.id,
    orgId: pass.orgId,
    mode: pass.mode,
    status: pass.status,
    removedAt: pass.removedAt,
    holderEmail: pass.holderEmail,
    personalization: pass.personalization,
  });
  try {
    await batch(ctx.env.DB, replaceKeyStmts(ctx.env.DB, pass, keys));
  } catch (error) {
    const info = classifyD1Error(error, { triggers: true });
    if (!info) throw error;
    ctx.log.error('kiosk.lookup_index_failed', { orgId: pass.orgId, code: info.kind });
  }
}
