import { loadKekRing } from '../../platform/crypto.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { hasRolling } from './repo-rolling.ts';
import { prepareRollingSeed, type RollingSeedPlan } from './rolling-keys.ts';

/** The new seed for a scan code rotation: only a pass that rolls (has a seed row) gets one; no KEK load otherwise. */
export async function rollingRotationPlan(
  ctx: ServiceContext,
  orgId: string,
  passId: string,
  mode?: string,
): Promise<RollingSeedPlan | undefined> {
  if (!(await hasRolling(ctx.env.DB, orgId, passId))) return undefined;
  return prepareRollingSeed(ctx, await loadKekRing(ctx.env), orgId, passId, mode);
}
