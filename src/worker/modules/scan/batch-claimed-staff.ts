import type { ServiceContext } from '../../platform/service-context.ts';
import type { ScanActor } from './actor.ts';
import { getStaff } from './repo-staff.ts';
import { staffScope } from './staff-usable.ts';

/** The staff id a door claims, kept only when it names staff of this org; anything else is stored as no claim. */
export async function claimedStaffOf(
  ctx: ServiceContext,
  actor: ScanActor,
  id: string | undefined,
  seen: Map<string, boolean>,
): Promise<string | null> {
  if (!id) return null;
  let known = seen.get(id);
  if (known === undefined) {
    known =
      (await getStaff(ctx.env.DB, actor.orgId, id, staffScope(actor.mode, actor.scanner?.id))) !==
      null;
    seen.set(id, known);
    if (!known)
      ctx.log.info('scan.batch.claim_unknown', { orgId: actor.orgId, code: 'CLAIM_UNKNOWN' });
  }
  return known ? id : null;
}
