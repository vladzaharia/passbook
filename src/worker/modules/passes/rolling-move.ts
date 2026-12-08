import { rollingOf } from '../../../passkit/template/scan-rolling.ts';
import { entitlementJson } from '../../../shared/contracts/entitlements.ts';
import { loadKekRing } from '../../platform/crypto.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { resolveTemplate } from './builder.ts';
import type { Pass } from './repo-map.ts';
import { hasRolling } from './repo-rolling.ts';
import { rollingEntitlementValue } from './repo-rolling-reads.ts';
import { prepareRollingSeed, type RollingSeedPlan } from './rolling-keys.ts';

export interface RollingSeed {
  plan: RollingSeedPlan;
  intervalS: number;
}

/**
 * The fresh seed for the replacement of a rolling pass, when its template still rolls. The old pass's seed
 * never moves: it is deleted in the void's batch. A pass that did not roll gets none.
 */
export async function rollingSeedForMove(
  ctx: ServiceContext,
  old: Pass,
  made: Pass,
): Promise<RollingSeed | undefined> {
  if (!(await hasRolling(ctx.env.DB, old.orgId, old.id))) return undefined;
  // Read at the move, uncached (F8): an org that lost `passes.rolling` gets a static replacement, not a seed.
  const flag = await rollingEntitlementValue(ctx.env.DB, made.orgId);
  if (flag !== entitlementJson(1)) {
    ctx.log.warn('passes.rolling_move_unentitled', {
      orgId: made.orgId,
      passId: made.id,
      code: 'ROLLING_MOVE_UNENTITLED',
    });
    return undefined;
  }
  const { manifest } = await resolveTemplate(
    ctx,
    made.orgId,
    made.templateId,
    made.templateVersion,
  );
  const rolling = rollingOf(manifest);
  if (!rolling) return undefined;
  const plan = await prepareRollingSeed(
    ctx,
    await loadKekRing(ctx.env),
    made.orgId,
    made.id,
    made.mode,
  );
  return { plan, intervalS: rolling.interval };
}

/** Whether the replacement of `old` will roll: it rolls now and its org still holds `passes.rolling`. */
export async function replacementRolls(ctx: ServiceContext, old: Pass): Promise<boolean> {
  return (
    (await hasRolling(ctx.env.DB, old.orgId, old.id)) &&
    (await rollingEntitlementValue(ctx.env.DB, old.orgId)) === entitlementJson(1)
  );
}
