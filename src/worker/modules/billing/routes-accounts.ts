import {
  OrgBillingParamsSchema,
  OrgBillingSchema,
  SetBillingPlanSchema,
} from '../../../shared/contracts/billing-accounts.ts';
import { platformActorOf } from '../../platform/actor.ts';
import { ForbiddenError } from '../../platform/errors.ts';
import { createRouter, register } from '../../platform/openapi.ts';
import { assertKeyMayReadOrg, keyOrgNotFound } from '../../platform/repo-own-personal.ts';
import { serviceContext } from '../../platform/service-context.ts';
import { requestActor } from '../audit/http.ts';
import { requireNotPersonal } from '../orgs/personal-guard.ts';
import { authOf, tenantAuthorityOf } from '../passes/http.ts';
import { readOrgBilling, setOrgPlan } from './service-accounts.ts';

const noStore = async (
  c: { header: (name: string, value: string) => void },
  next: () => Promise<void>,
) => {
  await next();
  c.header('cache-control', 'no-store');
};

/** Mount at /api/v1/orgs. An organization's admins and `billing:read` keys see its billing summary. */
export const orgBillingRoutes = createRouter();
orgBillingRoutes.use('/:id/billing', noStore);

register(
  orgBillingRoutes,
  'billing',
  {
    method: 'get',
    path: '/{id}/billing',
    summary: "Read the organization's billing: account, plan and purchases",
    params: OrgBillingParamsSchema,
    response: OrgBillingSchema,
    codes: ['ORG_NOT_FOUND'],
    auth: { scope: 'billing:read', capability: 'billing:read' },
  },
  async (c) => {
    const { id } = c.req.valid('param');
    const ctx = serviceContext(c);
    const authority = await tenantAuthorityOf(ctx, authOf(c), id, 'billing:read');
    if (authority.orgId !== id) throw new ForbiddenError();
    return c.json(await readOrgBilling(ctx, id));
  },
);

/** Mount at /api/v1/platform. Moving an org to a plan moves money, so it carries the money flag. */
export const platformBillingRoutes = createRouter();

register(
  platformBillingRoutes,
  'billing',
  {
    method: 'post',
    path: '/orgs/{id}/billing/plan',
    summary: 'Move an organization to a plan of the newest catalog, from now',
    params: OrgBillingParamsSchema,
    body: SetBillingPlanSchema,
    response: OrgBillingSchema,
    codes: [
      'ORG_NOT_FOUND',
      'PLAN_NOT_FOUND',
      'PLAN_QUOTED',
      'CATALOG_NOT_FOUND',
      'BILLING_CHANGED',
    ],
    auth: { platform: 'platform:billing', key: true, money: true },
  },
  async (c) => {
    const { id } = c.req.valid('param');
    await assertKeyMayReadOrg(serviceContext(c), c.var.auth, id, keyOrgNotFound);
    await requireNotPersonal(c.env.DB, id);
    return c.json(
      await setOrgPlan(
        serviceContext(c),
        requestActor(c),
        id,
        c.req.valid('json'),
        platformActorOf(c, { scope: 'platform:billing' }),
      ),
    );
  },
);
