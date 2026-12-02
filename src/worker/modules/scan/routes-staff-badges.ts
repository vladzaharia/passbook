import { z } from 'zod';
import { IdParamSchema, IdSchema } from '../../../shared/contracts/common.ts';
import {
  CreateStaffBadgeSchema,
  ResetBadgePinResponseSchema,
  StaffBadgeListSchema,
  StaffBadgeSchema,
} from '../../../shared/contracts/scan-badges.ts';
import { currentUserId } from '../../platform/auth.ts';
import { type createRouter, register } from '../../platform/openapi.ts';
import { serviceContext } from '../../platform/service-context.ts';
import { STEP_UP_SECONDS } from '../../platform/sign-in-guard.ts';
import { authOf, type C } from '../passes/http.ts';
import { OrgQuery } from './routes-staff-admin.ts';
import { staffRateLimit } from './staff-admin.ts';
import {
  getBadge,
  linkBadge,
  listBadges,
  resetBadgePin,
  unlinkBadge,
} from './staff-admin-badges.ts';

type Router = ReturnType<typeof createRouter>;

const TAG = 'scan-staff';
/** An org admin who signed in again within ten minutes. A key holding `org:write` reaches the handler and gets 403. */
const LINK = {
  scope: 'org:write',
  capability: 'org:manage',
  stepUp: { maxAgeSec: STEP_UP_SECONDS },
} as const;
const BadgeParams = z.object({ id: IdSchema, badgeId: IdSchema });
const BadgeListQuery = OrgQuery.extend({
  includeEnded: z
    .enum(['true', 'false', '1', '0'])
    .transform((v) => v === 'true' || v === '1')
    .optional(),
});

/** Writes registered before the session guard, so they limit their own rate. */
async function writer(c: C) {
  const ctx = serviceContext(c);
  const auth = authOf(c);
  if (auth.kind === 'session') await staffRateLimit(ctx, currentUserId(c), true);
  return { ctx, auth };
}

/** Link, unlink and reset the personal badge PIN: before the session guard, so a key gets 403, not 401. */
export function registerStaffBadgeWrites(router: Router): void {
  register(
    router,
    TAG,
    {
      method: 'post',
      path: '/{id}/badges',
      summary: 'Link a pass to a staff member as their badge',
      auth: LINK,
      params: IdParamSchema,
      query: OrgQuery,
      body: CreateStaffBadgeSchema,
      response: StaffBadgeSchema,
      status: 201,
      codes: ['BADGE_PASS_AMBIGUOUS', 'BADGE_PASS_LINKED', 'BADGE_LIMIT', 'PASS_NOT_FOUND'],
    },
    async (c) => {
      const { ctx, auth } = await writer(c);
      const badge = await linkBadge(
        ctx,
        auth,
        c.req.valid('query').orgId,
        c.req.valid('param').id,
        c.req.valid('json'),
      );
      return c.json(badge, 201);
    },
  );
  register(
    router,
    TAG,
    {
      method: 'delete',
      path: '/{id}/badges/{badgeId}',
      summary: 'Unlink a staff badge and sign the person out of every scanner',
      auth: LINK,
      params: BadgeParams,
      query: OrgQuery,
      response: StaffBadgeSchema,
      codes: ['BADGE_NOT_FOUND'],
    },
    async (c) => {
      const { ctx, auth } = await writer(c);
      const { id, badgeId } = c.req.valid('param');
      return c.json(await unlinkBadge(ctx, auth, c.req.valid('query').orgId, id, badgeId));
    },
  );
  register(
    router,
    TAG,
    {
      method: 'post',
      path: '/{id}/badge-pin/reset',
      summary: 'Reset a staff member’s personal badge PIN',
      auth: LINK,
      params: IdParamSchema,
      query: OrgQuery,
      response: ResetBadgePinResponseSchema,
    },
    async (c) => {
      const { ctx, auth } = await writer(c);
      return c.json(
        await resetBadgePin(ctx, auth, c.req.valid('query').orgId, c.req.valid('param').id),
      );
    },
  );
}

/** A staff member's badges: console sessions only, after the session guard. No PIN material. */
export function registerStaffBadgeReads(router: Router): void {
  register(
    router,
    TAG,
    {
      method: 'get',
      path: '/{id}/badges',
      summary: 'List a staff member’s badges',
      params: IdParamSchema,
      query: BadgeListQuery,
      response: StaffBadgeListSchema,
    },
    async (c) => {
      const { orgId, includeEnded } = c.req.valid('query');
      const items = await listBadges(
        serviceContext(c),
        authOf(c),
        orgId,
        c.req.valid('param').id,
        includeEnded === true,
      );
      return c.json({ items });
    },
  );
  register(
    router,
    TAG,
    {
      method: 'get',
      path: '/{id}/badges/{badgeId}',
      summary: 'Read one staff badge',
      params: BadgeParams,
      query: OrgQuery,
      response: StaffBadgeSchema,
      codes: ['BADGE_NOT_FOUND'],
    },
    async (c) => {
      const { id, badgeId } = c.req.valid('param');
      return c.json(
        await getBadge(serviceContext(c), authOf(c), c.req.valid('query').orgId, id, badgeId),
      );
    },
  );
}
