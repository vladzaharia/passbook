import { z } from 'zod';
import {
  AddonListSchema,
  OrgIdParamsSchema,
  PurchaseBodySchema,
  PurchaseCreateSchema,
  PurchaseListSchema,
  PurchaseParamsSchema,
  PurchasePreviewSchema,
  PurchaseResultSchema,
} from '../../../shared/contracts/billing-purchases.ts';
import { BadRequestError } from '../../platform/errors.ts';
import { idempotencyKeyHeader, idempotentJson, principalOf } from '../../platform/idempotency.ts';
import { createRouter, register } from '../../platform/openapi.ts';
import { ownRoutesOnly } from '../../platform/router-scope.ts';
import { serviceContext } from '../../platform/service-context.ts';
import { requestActor } from '../audit/http.ts';
import { authOf, tenantAuthorityOf } from '../passes/http.ts';
import { listAddons, previewAddonPurchase } from './service-addons.ts';
import { createPurchase, listPurchases, removePurchase } from './service-purchase.ts';

const READ = { scope: 'billing:read', capability: 'billing:read' } as const;
const WRITE = { scope: 'billing:write', capability: 'billing:manage', money: true } as const;
const CODES = [
  'ORG_NOT_FOUND',
  'ADDON_NOT_FOUND',
  'ADDON_NOT_SOLD',
  'ADDON_INCLUDED',
  'BILLING_CHANGED',
] as const;
const RemoveQuerySchema = z.strictObject({
  both: z
    .enum(['true', 'false'])
    .default('false')
    .describe('Also remove the add-ons that need it.'),
});

/** Mount at /api/v1/orgs. Add-ons and packs: list, preview, buy, and remove at the period's end. */
export const orgPurchaseRoutes = createRouter();
orgPurchaseRoutes.use(
  '/:id/billing/*',
  ownRoutesOnly(
    orgPurchaseRoutes,
    async (c, next) => {
      await next();
      c.header('cache-control', 'no-store');
    },
    '/:id/billing/*',
  ),
);

register(
  orgPurchaseRoutes,
  'billing',
  {
    method: 'get',
    path: '/{id}/billing/addons',
    summary: 'Add-ons and packs sold on the plan, with what each needs',
    params: OrgIdParamsSchema,
    response: AddonListSchema,
    codes: [...CODES],
    auth: READ,
  },
  async (c) => {
    const { id } = c.req.valid('param');
    const ctx = serviceContext(c);
    await tenantAuthorityOf(ctx, authOf(c), id, 'billing:read');
    return c.json(await listAddons(ctx, id));
  },
);

register(
  orgPurchaseRoutes,
  'billing',
  {
    method: 'post',
    path: '/{id}/billing/purchases/preview',
    summary: 'Price an add-on with the add-ons it needs, and say what the next plan would save',
    params: OrgIdParamsSchema,
    body: PurchaseBodySchema,
    response: PurchasePreviewSchema,
    codes: [...CODES],
    auth: WRITE,
  },
  async (c) => {
    const { id } = c.req.valid('param');
    const ctx = serviceContext(c);
    await tenantAuthorityOf(ctx, authOf(c), id, 'billing:manage');
    return c.json(await previewAddonPurchase(ctx, id, c.req.valid('json')));
  },
);

register(
  orgPurchaseRoutes,
  'billing',
  {
    method: 'post',
    path: '/{id}/billing/purchases',
    summary: 'Buy an add-on with the add-ons it needs (Idempotency-Key)',
    params: OrgIdParamsSchema,
    body: PurchaseCreateSchema,
    response: PurchaseResultSchema,
    status: 201,
    codes: [
      ...CODES,
      'AUTOUP_INSTEAD',
      'AUTOUP_UNAVAILABLE',
      'PREVIEW_CHANGED',
      'IDEMPOTENCY_KEY_REQUIRED',
    ],
    auth: WRITE,
  },
  async (c) => {
    const { id } = c.req.valid('param');
    const ctx = serviceContext(c);
    const auth = authOf(c);
    const body = c.req.valid('json');
    const authority = await tenantAuthorityOf(ctx, auth, id, 'billing:manage');
    const key = idempotencyKeyHeader(c.req.header('idempotency-key'));
    if (!key) throw new BadRequestError('Send an Idempotency-Key.', 'IDEMPOTENCY_KEY_REQUIRED');
    return idempotentJson(
      c,
      ctx,
      { orgId: id, mode: authority.mode, principal: principalOf(auth), body },
      201,
      () => createPurchase(ctx, requestActor(c), authority, body, key),
    );
  },
);

register(
  orgPurchaseRoutes,
  'billing',
  {
    method: 'get',
    path: '/{id}/billing/purchases',
    summary: 'Add-ons the organization holds or has coming',
    params: OrgIdParamsSchema,
    response: PurchaseListSchema,
    codes: [...CODES],
    auth: READ,
  },
  async (c) => {
    const { id } = c.req.valid('param');
    const ctx = serviceContext(c);
    await tenantAuthorityOf(ctx, authOf(c), id, 'billing:read');
    return c.json(await listPurchases(ctx, id));
  },
);

register(
  orgPurchaseRoutes,
  'billing',
  {
    method: 'delete',
    path: '/{id}/billing/purchases/{pid}',
    summary: "Remove an add-on at the period's end",
    params: PurchaseParamsSchema,
    query: RemoveQuerySchema,
    response: PurchaseResultSchema,
    codes: [...CODES, 'PURCHASE_NOT_FOUND', 'PLAN_HOLD', 'ADDON_REQUIRED', 'OVER_NEW_LIMIT'],
    auth: WRITE,
  },
  async (c) => {
    const { id, pid } = c.req.valid('param');
    const { both } = c.req.valid('query');
    const ctx = serviceContext(c);
    const authority = await tenantAuthorityOf(ctx, authOf(c), id, 'billing:manage');
    return c.json(await removePurchase(ctx, requestActor(c), authority, pid, both === 'true'));
  },
);
