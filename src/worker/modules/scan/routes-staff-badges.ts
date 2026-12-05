import { z } from 'zod';
import { IdParamSchema, IdSchema } from '../../../shared/contracts/common.ts';
import {
  CreateStaffBadgeSchema,
  LinkStaffBadgeResponseSchema,
  ResetBadgePinRequestSchema,
  ResetBadgePinResponseSchema,
  SetupCodeIssueSchema,
  StaffBadgeListSchema,
  StaffBadgePreviewQuerySchema,
  StaffBadgePreviewSchema,
  StaffBadgeSchema,
} from '../../../shared/contracts/scan-badges.ts';
import { currentUserId } from '../../platform/auth.ts';
import { type createRouter, register } from '../../platform/openapi.ts';
import { serviceContext } from '../../platform/service-context.ts';
import { STEP_UP_SECONDS } from '../../platform/sign-in-guard.ts';
import { authOf, type C } from '../passes/http.ts';
import { newSetupCode } from './badge-setup-issue.ts';
import { resetBadgePinWithSetup } from './badge-setup-reset.ts';
import { credentialOnce, withoutSecrets } from './credential-once.ts';
import { OrgQuery } from './routes-staff-access.ts';
import { staffRateLimit } from './staff-admin.ts';
import { getBadge, listBadges, unlinkBadge } from './staff-admin-badges.ts';
import { linkBadge, previewBadge } from './staff-admin-badges-link.ts';

type Router = ReturnType<typeof createRouter>;

const TAG = 'scan-staff';
/** A person who signed in again within ten minutes, never a key; the service proves `org:manage`. */
const LINK = { human: true, requestMode: true, stepUp: { maxAgeSec: STEP_UP_SECONDS } } as const;
/** Ending a badge only tightens: a person with `scanning:manage`, no step-up, so a lost badge ends fast. */
const UNLINK = { human: true, requestMode: true } as const;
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

/** Link, unlink and reset the personal badge PIN: person-only, so a key is never a caller. */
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
      response: LinkStaffBadgeResponseSchema,
      status: 201,
      codes: [
        'BADGE_PASS_AMBIGUOUS',
        'BADGE_PASS_LINKED',
        'BADGE_LIMIT',
        'BADGE_LINK_LOST',
        'BADGE_TAGS_CHANGED',
        'PASS_NOT_FOUND',
        'SCAN_STAFF_CHANGED',
      ],
    },
    async (c) => {
      const { ctx, auth } = await writer(c);
      const { orgId } = c.req.valid('query');
      const staffId = c.req.valid('param').id;
      const input = c.req.valid('json');
      // The code is in the first answer only; an `Idempotency-Key` replay stores it as null.
      return credentialOnce(c, ctx, {
        orgId,
        body: { staffId, input },
        status: 201,
        execute: () => linkBadge(ctx, auth, orgId, staffId, input),
        redact: (v) => withoutSecrets(LinkStaffBadgeResponseSchema, v, ['setupCode']),
      });
    },
  );
  register(
    router,
    TAG,
    {
      method: 'delete',
      path: '/{id}/badges/{badgeId}',
      summary: 'Unlink a staff badge and sign the person out of every scanner',
      auth: UNLINK,
      params: BadgeParams,
      query: OrgQuery,
      response: StaffBadgeSchema,
      codes: ['BADGE_NOT_FOUND', 'SCAN_STAFF_CHANGED'],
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
      body: ResetBadgePinRequestSchema,
      bodyOptional: true,
      response: ResetBadgePinResponseSchema,
      codes: ['BADGE_NOT_FOUND', 'SCAN_STAFF_CHANGED'],
    },
    async (c) => {
      const { ctx, auth } = await writer(c);
      const { orgId } = c.req.valid('query');
      const staffId = c.req.valid('param').id;
      const { badgeId } = c.req.valid('json');
      return credentialOnce(c, ctx, {
        orgId,
        body: { staffId, badgeId },
        status: 200,
        execute: () => resetBadgePinWithSetup(ctx, auth, orgId, staffId, badgeId),
        redact: (v) => ({
          ...v,
          ...(v.setup ? { setup: { ...v.setup, setupCode: null } } : {}),
        }),
      });
    },
  );
  register(
    router,
    TAG,
    {
      method: 'post',
      path: '/{id}/badges/{badgeId}/setup-code',
      summary: 'Issue a new setup code for a badge; the old code stops working',
      auth: LINK,
      params: BadgeParams,
      query: OrgQuery,
      response: SetupCodeIssueSchema,
      codes: ['BADGE_NOT_FOUND', 'BADGE_PIN_ALREADY_SET', 'SCAN_STAFF_CHANGED'],
    },
    async (c) => {
      const { ctx, auth } = await writer(c);
      const { orgId } = c.req.valid('query');
      const { id, badgeId } = c.req.valid('param');
      return credentialOnce(c, ctx, {
        orgId,
        body: { id, badgeId },
        status: 200,
        execute: () => newSetupCode(ctx, auth, orgId, id, badgeId),
        redact: (v) => ({ ...v, setupCode: null }),
      });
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
      path: '/{id}/badges/preview',
      summary: 'Show the pass and tags a badge link would take in',
      params: IdParamSchema,
      query: OrgQuery.extend(StaffBadgePreviewQuerySchema.shape),
      response: StaffBadgePreviewSchema,
      codes: ['BADGE_PASS_AMBIGUOUS', 'PASS_NOT_FOUND'],
    },
    async (c) => {
      const { orgId, ...query } = c.req.valid('query');
      return c.json(
        await previewBadge(serviceContext(c), authOf(c), orgId, c.req.valid('param').id, query),
      );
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
