import { rollingOf } from '../../../passkit/template/scan-rolling.ts';
import { entitlementJson } from '../../../shared/contracts/entitlements.ts';
import { loadKekRing } from '../../platform/crypto.ts';
import { first } from '../../platform/db.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { resolveTemplate } from './builder.ts';
import type { Pass } from './repo-map.ts';
import { hasRolling } from './repo-rolling.ts';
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
  const flag = await first<{ value: string }>(
    ctx.env.DB,
    "SELECT value FROM org_entitlement_values WHERE org_id = ? AND key = 'passes.rolling'",
    [made.orgId],
  );
  if (flag?.value !== entitlementJson(1)) {
    ctx.log.warn('passes.rolling_move_unentitled', {
      orgId: made.orgId,
      passId: made.id,
      code: 'PASS_ROLLING_UNENTITLED',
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
  const plan = await prepareRollingSeed(ctx, await loadKekRing(ctx.env), made.orgId, made.id);
  return { plan, intervalS: rolling.interval };
}
