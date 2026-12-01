import { bump } from '../../platform/counters.ts';
import { holdTargetForOwner, noteDrift, type Who } from './effects.ts';
import type { DriftRow } from './repo-drift.ts';
import { HOLD_CAP, type RunEnv } from './run-env.ts';
import type { Target } from './types.ts';

/**
 * The owner took a role PassBook saw: hold it and end its sessions. A dry run, or more removals in the hour than
 * a feed fault would explain (`HOLD_CAP`, counted per hour like the breaker's `ref`, across runs), records the
 * difference and changes nothing. True when the hold was applied.
 */
export async function holdOrReport(
  env: RunEnv,
  who: Who,
  target: Target,
  open: readonly DriftRow[],
): Promise<boolean> {
  const { ctx, runId } = env;
  if (env.dry) return noteDrift(ctx, runId, who, target, 'owner_removed', open).then(() => false);
  const hour = Math.floor(ctx.clock.now() / 3_600_000);
  const held = await bump(ctx.env.DB, `idp:holds:${hour}`, hour * 3_600_000);
  if (held > HOLD_CAP) {
    if (held === HOLD_CAP + 1)
      ctx.log.error('idp.hold_breaker', { code: 'IDP_HOLD_BREAKER', limit: HOLD_CAP });
    return noteDrift(ctx, runId, who, target, 'owner_removed', open).then(() => false);
  }
  await holdTargetForOwner(ctx, runId, who, target);
  return true;
}
