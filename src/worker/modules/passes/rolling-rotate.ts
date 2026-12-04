import { loadKekRing } from '../../platform/crypto.ts';
import { first } from '../../platform/db.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { reseedRolling } from './repo-rolling-reseed.ts';
import { prepareRollingSeed } from './rolling-keys.ts';

/**
 * Replaces the pass's seed now, so every code made from the old one stops verifying (a platform action with
 * no tenant principal, like the KEK reseed). One batch, compare-and-set on the current handle: the new
 * seed, the marks cleared, `passes.version` bumped, and the Apple devices listed and pushed in the next
 * minute's refresh. Returns false for a pass that does not roll or whose seed changed meanwhile.
 * `reason` is a stable code, never free text.
 */
export async function rotateRollingNow(
  ctx: ServiceContext,
  pass: { id: string; orgId: string },
  reason: string,
): Promise<boolean> {
  const row = await first<{ mode: string; handle_ref: string; key_version: number }>(
    ctx.env.DB,
    'SELECT mode, handle_ref, key_version FROM pass_rolling WHERE pass_id = ? AND org_id = ?',
    [pass.id, pass.orgId],
  );
  if (!row) return false;
  const plan = await prepareRollingSeed(ctx, await loadKekRing(ctx.env), pass.orgId, pass.id);
  const applied = await reseedRolling(ctx.env.DB, plan, {
    orgId: pass.orgId,
    mode: row.mode,
    oldHandleRef: row.handle_ref,
    oldVersion: row.key_version,
    now: ctx.clock.now(),
  });
  if (applied)
    ctx.log.info('passes.rolling_rotated', { orgId: pass.orgId, passId: pass.id, reason });
  return applied;
}
