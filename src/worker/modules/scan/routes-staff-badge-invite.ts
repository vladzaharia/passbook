import { z } from 'zod';
import { IdSchema } from '../../../shared/contracts/common.ts';
import {
  BadgeInviteResponseSchema,
  BadgeNotMeResponseSchema,
} from '../../../shared/contracts/scan-badges.ts';
import { currentUserId } from '../../platform/auth.ts';
import { NotFoundError, UnauthenticatedError } from '../../platform/errors.ts';
import { ipPrefix } from '../../platform/ip.ts';
import { type createRouter, register } from '../../platform/openapi.ts';
import { clientIp } from '../../platform/rate-limit.ts';
import { serviceContext } from '../../platform/service-context.ts';
import { authOf, tenantAuthorityOf } from '../passes/http.ts';
import { inviteBadge } from './badge-invite.ts';
import { dismissBadgeReview } from './badge-review.ts';
import { orgOf } from './key-credentials.ts';
import { staffRateLimit, staffTarget } from './staff-admin.ts';

type Router = ReturnType<typeof createRouter>;

const TAG = 'scan-staff';
const BadgeParams = z.object({ id: IdSchema, badgeId: IdSchema });
/** An org-bound key may omit `orgId`; a session names one. */
const KeyOrgQuery = z.object({
  orgId: IdSchema.optional().describe(
    'Optional for an org-bound key, which acts in its own organization.',
  ),
});

/** Resend the invite (a console session or a live `scanning:admin` key); dismiss a review (a person). */
export function registerStaffBadgeInvite(router: Router): void {
  register(
    router,
    TAG,
    {
      method: 'post',
      path: '/{id}/badges/{badgeId}/invite',
      summary: 'Send the badge invite again',
      auth: { scope: 'scanning:admin', capability: 'scanning:manage' },
      params: BadgeParams,
      query: KeyOrgQuery,
      response: BadgeInviteResponseSchema,
      codes: ['BADGE_NOT_FOUND', 'BADGE_READY', 'SCAN_STAFF_CHANGED', 'SCAN_STAFF_NOT_FOUND'],
    },
    async (c) => {
      const ctx = serviceContext(c);
      const auth = authOf(c);
      if (auth.kind !== 'session' && auth.kind !== 'api_key') throw new UnauthenticatedError();
      const actorId = auth.kind === 'api_key' ? auth.keyId : currentUserId(c);
      await staffRateLimit(ctx, actorId, true);
      const orgId = orgOf(auth, c.req.valid('query').orgId);
      const { id, badgeId } = c.req.valid('param');
      const authority = await tenantAuthorityOf(ctx, auth, orgId, 'scanning:manage');
      const staff = await staffTarget(ctx, orgId, id);
      if (!staff) throw new NotFoundError('Staff member not found.', 'SCAN_STAFF_NOT_FOUND');
      return c.json(
        await inviteBadge(ctx, authority, actorId, ipPrefix(clientIp(c)), {
          orgId,
          staffId: id,
          staffName: staff.name,
          badgeId,
        }),
      );
    },
  );
  register(
    router,
    TAG,
    {
      method: 'post',
      path: '/{id}/badges/{badgeId}/review/dismiss',
      summary: 'Dismiss the review on a staff badge',
      auth: { human: true, requestMode: true },
      params: BadgeParams,
      query: z.object({ orgId: IdSchema }),
      response: BadgeNotMeResponseSchema,
      codes: ['BADGE_NOT_FOUND', 'SCAN_STAFF_CHANGED'],
    },
    async (c) => {
      const ctx = serviceContext(c);
      const auth = authOf(c);
      if (auth.kind === 'session') await staffRateLimit(ctx, currentUserId(c), true);
      const { id, badgeId } = c.req.valid('param');
      return c.json(await dismissBadgeReview(ctx, auth, c.req.valid('query').orgId, id, badgeId));
    },
  );
}
