import type { ServiceContext } from '../../platform/service-context.ts';
import { getIdempotencyKey } from '../passes/repo-ops.ts';
import { getPass } from '../passes/repo-read-pass.ts';

/**
 * The pass behind this walk-in's key, when `createPassIdempotent` threw after its batch committed
 * (the delivery enqueue or the detail read): the pass exists, so the walk-in is settled, not refused.
 */
export async function committedWalkInPass(
  ctx: ServiceContext,
  orgId: string,
  scannerId: string,
  key: string,
): Promise<{ id: string } | null> {
  const claim = await getIdempotencyKey(ctx.env.DB, orgId, `kiosk:${scannerId}:${key}`);
  const pass = claim?.resourceId ? await getPass(ctx.env.DB, claim.resourceId, orgId) : null;
  return pass ? { id: pass.id } : null;
}
