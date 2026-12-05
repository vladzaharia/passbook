import { type AssuranceLevel, maxLevel, meets } from '../../../shared/contracts/assurance.ts';
import type { Mode } from '../../../shared/contracts/common.ts';
import { BADGE_LIMITS } from '../../../shared/contracts/scan-badges.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { readBadgePolicy } from '../settings/badge-settings.ts';
import { credentialLevel } from './badge-level.ts';
import { reachRows } from './repo-help-reach.ts';

/**
 * How many people could approve this request now: signed in on another staff device of the session,
 * in the role it needs, with a live binding, and at the level it needs or able to step up to it (a badge
 * binding, when High is enough). A device with an admin joined is not counted.
 */
export async function reachableResponders(
  ctx: ServiceContext,
  at: {
    orgId: string;
    mode: Mode;
    sessionId: string;
    requesterScannerId: string;
    requesterStaffId: string | null;
    needs: 'manager' | 'desk';
    needsLevel: AssuranceLevel;
  },
): Promise<number> {
  const now = ctx.clock.now();
  const rows = await reachRows(ctx.env.DB, at, now);
  const { policy } = await readBadgePolicy(ctx, at.orgId);
  const pinLevel = credentialLevel({ factor: 'staff-pin', pin: 'staff' }, policy);
  return rows.filter((r) => {
    if (r.staff_via !== 'badge' || !r.staff_level) return meets(pinLevel, at.needsLevel);
    const stepLive =
      r.staff_step_level !== null &&
      r.staff_step_seen_at !== null &&
      now - r.staff_step_seen_at <= BADGE_LIMITS.stepUpIdleMs;
    const held =
      stepLive && r.staff_step_level ? maxLevel(r.staff_level, r.staff_step_level) : r.staff_level;
    return meets(held, at.needsLevel) || meets('high', at.needsLevel);
  }).length;
}
