import { type AssuranceLevel, maxLevel, meets } from '../../../shared/contracts/assurance.ts';
import type { Mode } from '../../../shared/contracts/common.ts';
import { BADGE_LIMITS } from '../../../shared/contracts/scan-badges.ts';
import { all } from '../../platform/db.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { readBadgePolicy } from '../settings/badge-settings.ts';
import { credentialLevel } from './badge-level.ts';
import { liveBindingSql } from './repo-staff-binding-check.ts';

interface ReachRow {
  staff_via: string | null;
  staff_level: AssuranceLevel | null;
  staff_step_level: AssuranceLevel | null;
  staff_step_seen_at: number | null;
}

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
  const live = liveBindingSql('s', 'st', now);
  const rows = await all<ReachRow>(
    ctx.env.DB,
    `SELECT s.staff_via, s.staff_level, s.staff_step_level, s.staff_step_seen_at
       FROM scanning_devices d
       JOIN scanners s ON s.id = d.scanner_id AND s.org_id = d.org_id
       JOIN scan_staff st ON st.id = s.staff_id AND st.org_id = s.org_id
      WHERE s.org_id = ? AND s.mode = ? AND d.session_id = ? AND s.id <> ?
        AND s.revoked_at IS NULL AND s.token_hash IS NOT NULL AND s.staff_id IS NOT NULL
        AND d.admin_user_id IS NULL
        AND s.staff_id <> COALESCE(?, '') AND s.device_role = 'scan'
        AND st.role IN (${at.needs === 'manager' ? "'manager'" : "'desk', 'manager'"}) AND ${live.sql}`,
    [at.orgId, at.mode, at.sessionId, at.requesterScannerId, at.requesterStaffId, ...live.params],
  );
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
