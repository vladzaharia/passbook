import {
  CloseBillingResultSchema,
  PlanChangeBodySchema,
  PlanChangeParamsSchema,
  PlanChangePreviewSchema,
  PlanChangeQuerySchema,
  PlanChangeResultSchema,
  ScheduledChangeResultSchema,
  UndoResultSchema,
} from '../../../shared/contracts/billing-plan-change.ts';
import { ForbiddenError } from '../../platform/errors.ts';
import { createRouter, register } from '../../platform/openapi.ts';
import { ownRoutesOnly } from '../../platform/router-scope.ts';
import { serviceContext } from '../../platform/service-context.ts';
import { requestActor } from '../audit/http.ts';
import { authOf, tenantAuthorityOf } from '../passes/http.ts';
import { closeOrgBilling } from './service-org-close.ts';
import {
  applyPlanChange,
  dropScheduledChange,
  previewPlanChange,
  undoPlanChange,
} from './service-plan-change.ts';

const PLAN_CODES = [
  'ORG_NOT_FOUND',
  'PLAN_NOT_AVAILABLE',
  'PLAN_NOT_CHANGEABLE',
  'PLAN_UNCHANGED',
  'PLAN_HOLD',
  'OVER_NEW_LIMIT',
  'STUB_TOO_MANY_LIVE',
  'ADDON_REQUIRED',
  'ADDON_NOT_KEEPABLE',
  'BILLING_CHANGED',
] as const;

const auth = { scope: 'billing:write', capability: 'billing:manage', money: true } as const;

/** Mount at /api/v1/orgs. Plan changes move money: a billing manager with a step-up, or a `billing:write` key. */
export const orgPlanChangeRoutes = createRouter();
orgPlanChangeRoutes.use(
  '/:id/billing/*',
  ownRoutesOnly(
    orgPlanChangeRoutes,
    async (c, next) => {
      await next();
      c.header('cache-control', 'no-store');
    },
    '/:id/billing/*',
  ),
);

async function authorityFor(c: Parameters<typeof serviceContext>[0], orgId: string) {
  const authority = await tenantAuthorityOf(serviceContext(c), authOf(c), orgId, 'billing:manage');
  if (authority.orgId !== orgId) throw new ForbiddenError();
  return authority;
}

register(
  orgPlanChangeRoutes,
  'billing',
  {
    method: 'get',
    path: '/{id}/billing/plan-change/preview',
    summary: 'Preview a plan change: what it costs, ends and keeps, as it would be applied',
    params: PlanChangeParamsSchema,
    query: PlanChangeQuerySchema,
    response: PlanChangePreviewSchema,
    codes: [...PLAN_CODES],
    auth: { scope: 'billing:write', capability: 'billing:manage' },
  },
  async (c) => {
    const { id } = c.req.valid('param');
    const q = c.req.valid('query');
    await authorityFor(c, id);
    const keepAddons = (q.keep ? q.keep.split(',').filter(Boolean) : []).map((part) => {
      const [addonId = '', n] = part.split(':');
      return { addonId, quantity: Math.max(1, Number.parseInt(n ?? '1', 10) || 1) };
    });
    return c.json(
      await previewPlanChange(serviceContext(c), id, {
        plan: q.plan,
        interval: q.interval,
        ...(keepAddons.length ? { keepAddons } : {}),
      }),
    );
  },
);

register(
  orgPlanChangeRoutes,
  'billing',
  {
    method: 'post',
    path: '/{id}/billing/plan-change',
    summary: 'Change the plan: an upgrade now, a downgrade at the next period start',
    params: PlanChangeParamsSchema,
    body: PlanChangeBodySchema,
    response: PlanChangeResultSchema,
    codes: [...PLAN_CODES],
    auth,
  },
  async (c) => {
    const { id } = c.req.valid('param');
    const authority = await authorityFor(c, id);
    return c.json(
      await applyPlanChange(
        serviceContext(c),
        requestActor(c),
        id,
        { kind: 'org', authority },
        c.req.valid('json'),
      ),
    );
  },
);

register(
  orgPlanChangeRoutes,
  'billing',
  {
    method: 'post',
    path: '/{id}/billing/plan-change/undo',
    summary: 'Undo a chosen upgrade within seven days of the same period',
    params: PlanChangeParamsSchema,
    response: UndoResultSchema,
    codes: ['ORG_NOT_FOUND', 'UNDO_NOT_ALLOWED', 'BILLING_CHANGED'],
    auth,
  },
  async (c) => {
    const { id } = c.req.valid('param');
    const authority = await authorityFor(c, id);
    return c.json(
      await undoPlanChange(serviceContext(c), requestActor(c), id, { kind: 'org', authority }),
    );
  },
);

register(
  orgPlanChangeRoutes,
  'billing',
  {
    method: 'delete',
    path: '/{id}/billing/scheduled-change',
    summary: 'Remove the scheduled downgrade and the add-ons kept with it',
    params: PlanChangeParamsSchema,
    response: ScheduledChangeResultSchema,
    codes: ['ORG_NOT_FOUND', 'BILLING_CHANGED'],
    auth,
  },
  async (c) => {
    const { id } = c.req.valid('param');
    const authority = await authorityFor(c, id);
    return c.json(
      await dropScheduledChange(serviceContext(c), requestActor(c), id, { kind: 'org', authority }),
    );
  },
);

register(
  orgPlanChangeRoutes,
  'billing',
  {
    method: 'post',
    path: '/{id}/billing/close',
    summary: 'End the subscription and add-ons now and create the final statement',
    params: PlanChangeParamsSchema,
    response: CloseBillingResultSchema,
    codes: ['ORG_NOT_FOUND', 'BILLING_CHANGED'],
    auth,
  },
  async (c) => {
    const { id } = c.req.valid('param');
    const authority = await authorityFor(c, id);
    return c.json(
      await closeOrgBilling(serviceContext(c), requestActor(c), id, { kind: 'org', authority }),
    );
  },
);
