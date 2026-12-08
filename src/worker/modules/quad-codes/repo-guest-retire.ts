import type { Mode } from '../../../shared/contracts/common.ts';
import { jobGrant } from '../../platform/authority.ts';
import { exists } from '../../platform/authority-cond.ts';
import { first } from '../../platform/db.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { retireGuestRow } from './repo-guest.ts';

/**
 * Revokes the live guest code of a pass whose texts cannot be rewritten, with one audit row (no code in it).
 * False when the pass had no live guest code.
 */
export async function retireUnreadableGuest(
  ctx: ServiceContext,
  pass: { passId: string; orgId: string; mode: Mode },
): Promise<boolean> {
  ctx.log.warn('passes.guest_legacy_unreadable_pass', {
    code: 'GUEST_LEGACY_UNREADABLE',
    orgId: pass.orgId,
    passId: pass.passId,
  });
  const db = ctx.env.DB;
  const live = await first<{ id: string }>(
    db,
    `SELECT id FROM pass_quad_codes WHERE pass_id = ? AND org_id = ? AND mode = ? AND source = 'guest' AND retired_at IS NULL`,
    [pass.passId, pass.orgId, pass.mode],
  );
  if (!live) return false;
  const now = ctx.clock.now();
  const g = jobGrant(ctx, {
    purpose: 'org_mode.job.passes.guest_legacy',
    job: 'passes.guest_legacy',
    orgId: pass.orgId,
    mode: pass.mode,
    target: pass.passId,
    checks: [],
  });
  const liveRow = [exists('pass_quad_codes', { id: live.id, source: 'guest', retired_at: null })];
  g.audit(
    {
      at: now,
      orgId: pass.orgId,
      actorType: 'system',
      actorId: null,
      action: 'pass.guest_code_retired',
      targetType: 'pass',
      targetId: pass.passId,
      requestId: ctx.requestId ?? null,
      ipPrefix: null,
      detail: JSON.stringify({ reason: 'unreadable' }),
    },
    liveRow,
  );
  retireGuestRow(g, live.id, now);
  await g.commit();
  return true;
}
