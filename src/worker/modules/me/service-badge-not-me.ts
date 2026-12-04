import type { z } from 'zod';
import type { BadgeNotMeResponseSchema } from '../../../shared/contracts/scan-badges.ts';
import { claim } from '../../platform/counters.ts';
import { NotFoundError } from '../../platform/errors.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { recordAudit } from '../audit/service.ts';
import { mailBadgeNotice } from '../scan/staff-badge-notice.ts';
import { ownedBadge } from './repo-badge-pin.ts';

const DAY = 24 * 60 * 60_000;

/**
 * "Not me": the holder says the PIN set on their badge was not theirs. It audits the report and tells
 * the org admins; it changes nothing else, so the PIN stays until an admin resets it. One report a day
 * per badge is audited and mailed, so the route cannot be used to flood the admins.
 */
export async function reportBadgePinNotMe(
  ctx: ServiceContext,
  session: { userId: string; sessionId: string },
  staffId: string,
  badgeId: string,
): Promise<z.infer<typeof BadgeNotMeResponseSchema>> {
  const now = ctx.clock.now();
  const badge = await ownedBadge(ctx.env.DB, session.userId, staffId, session.sessionId, badgeId);
  if (!badge) throw new NotFoundError('Badge not found.', 'BADGE_NOT_FOUND');
  const key = `scan:bnotme:${badge.orgId}:${badge.badgeId}`;
  if (!(await claim(ctx.env.DB, key, now - (now % DAY)))) return { ok: true };
  await recordAudit(ctx, {
    orgId: badge.orgId,
    actorType: 'user',
    actorId: session.userId,
    action: 'scan_staff.badge_pin_not_me',
    targetType: 'scan_staff',
    targetId: staffId,
    detail: { badgeId: badge.badgeId, mode: badge.mode },
  });
  // A Test badge is audited but never mails the real admins.
  if (badge.mode !== 'live') return { ok: true };
  await mailBadgeNotice(ctx, {
    orgId: badge.orgId,
    mode: badge.mode,
    kind: 'pin_not_me',
    staffName: badge.staffName,
    staffId,
    passIds: [],
    aboutPassId: badge.passId,
  });
  return { ok: true };
}
