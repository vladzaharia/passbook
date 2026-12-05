import type { AuthContext } from '../../platform/auth.ts';
import { exactlyOne } from '../../platform/authority-checks.ts';
import { NotFoundError } from '../../platform/errors.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { audited } from './repo-admin-grant.ts';
import { findStaffBadge } from './repo-staff-badges.ts';
import { actor, authorized, badgeGrant } from './staff-admin-badges.ts';

/**
 * Closes a badge's "Not me" review without touching the PIN: one audit row, which the derived review
 * flag reads. A person with `org:manage`; the row names the badge and no secret.
 */
export async function dismissBadgeReview(
  ctx: ServiceContext,
  auth: AuthContext,
  orgId: string,
  staffId: string,
  badgeId: string,
): Promise<{ ok: true }> {
  const { authority } = await authorized(ctx, auth, orgId, staffId, 'org:manage');
  const row = await findStaffBadge(ctx.env.DB, orgId, badgeId);
  if (!row || row.staffId !== staffId || row.mode !== authority.mode)
    throw new NotFoundError('Badge not found.', 'BADGE_NOT_FOUND');
  const g = badgeGrant(
    ctx,
    'org_mode.scan.badge.review_dismiss',
    authority,
    staffId,
    [],
    [exactlyOne('scan_staff_badges', { id: badgeId, staff_id: staffId }, undefined, 'config')],
  );
  g.add(
    audited(g, ctx, {
      orgId,
      ...actor(authority),
      action: 'scan_staff.badge_review_dismiss',
      targetType: 'scan_staff',
      targetId: staffId,
      detail: { badgeId },
    }),
  );
  await g.commit();
  return { ok: true };
}
