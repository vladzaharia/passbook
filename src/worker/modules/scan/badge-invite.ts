import type { z } from 'zod';
import type { BadgeInviteResponseSchema } from '../../../shared/contracts/scan-badges.ts';
import { exactlyOne } from '../../platform/authority-checks.ts';
import { bump } from '../../platform/counters.ts';
import { AppError, ConflictError, NotFoundError, RateLimitedError } from '../../platform/errors.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import type { TenantPassWrite } from '../passes/http.ts';
import { badgeOnboardingState } from './badge-onboarding.ts';
import { adminActorOf, adminGrant, audited } from './repo-admin-grant.ts';
import { findStaffBadge } from './repo-staff-badges.ts';
import { mailBadgeNotice } from './staff-badge-notice.ts';

const DAY = 86_400_000;
/** Invites a badge may send a day, resends included. */
export const INVITES_PER_DAY = 3;

/** The invite grant writes no table: the audit row is its only effect. */
export const INVITE_PURPOSE = 'org_mode.scan.badge.invite';

/**
 * Sends the invite notice for an active badge again. Allowed for a console session or a live
 * `scanning:admin` key; refused with 409 `BADGE_READY` once the badge is set up and in Wallet, and with
 * 429 after three a day. The audit row (`scan_staff.badge_invite`) is the record the invite count reads.
 */
export async function inviteBadge(
  ctx: ServiceContext,
  authority: TenantPassWrite,
  actorId: string,
  ip: string | null,
  input: { orgId: string; staffId: string; staffName: string; badgeId: string },
): Promise<z.infer<typeof BadgeInviteResponseSchema>> {
  const { orgId, staffId, badgeId } = input;
  const db = ctx.env.DB;
  const row = await findStaffBadge(db, orgId, badgeId);
  if (!row || row.staffId !== staffId || row.mode !== authority.mode || row.endedAt !== null)
    throw new NotFoundError('Badge not found.', 'BADGE_NOT_FOUND');
  const now = ctx.clock.now();
  const state = (await badgeOnboardingState(db, orgId, authority.mode, [badgeId], now)).get(
    badgeId,
  );
  if (state?.state === 'ready')
    throw new ConflictError('This badge is already set up.', 'BADGE_READY');
  const day = now - (now % DAY);
  const key = `scan:binvite:${orgId}:${badgeId}:${day}`;
  if ((await bump(db, key, day)) > INVITES_PER_DAY) {
    await bump(db, key, day, -1);
    throw new RateLimitedError(Math.max(1, Math.ceil((day + DAY - now) / 1000)));
  }
  const g = adminGrant(
    ctx,
    INVITE_PURPOSE,
    actorId,
    authority,
    orgId,
    [
      exactlyOne(
        'scan_staff_badges',
        { id: badgeId, staff_id: staffId, ended_at: null },
        undefined,
        'config',
      ),
    ],
    { config: 'SCAN_STAFF_CHANGED', lineage: 'SCAN_STAFF_CHANGED' },
    staffId,
    [],
  );
  g.add(
    audited(g, ctx, {
      orgId,
      ...adminActorOf(authority, actorId, ip),
      action: 'scan_staff.badge_invite',
      targetType: 'scan_staff',
      targetId: staffId,
      detail: { badgeId },
    }),
  );
  try {
    await g.commit();
  } catch (error) {
    // A refusal raised before the write landed gives the count back; an unknown error may follow the write.
    if (error instanceof AppError) await bump(db, key, day, -1);
    throw error;
  }
  await mailBadgeNotice(ctx, {
    orgId,
    mode: authority.mode,
    kind: 'invite',
    staffName: input.staffName,
    passIds: [row.passId],
    badgeIds: { [row.passId]: badgeId },
    admins: false,
  });
  return { invitedAt: now };
}
