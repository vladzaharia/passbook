import {
  BillingProjectionSchema,
  OverageCapSchema,
  OverageParamsSchema,
  SetOverageCapSchema,
} from '../../../shared/contracts/billing-overage.ts';
import { ForbiddenError } from '../../platform/errors.ts';
import { createRouter, register } from '../../platform/openapi.ts';
import { serviceContext } from '../../platform/service-context.ts';
import { requestActor } from '../audit/http.ts';
import { authOf, tenantAuthorityOf } from '../passes/http.ts';
import { readBillingProjection, readOverageCap, setOverageCap } from './service-overage.ts';

const noStore = async (
  c: { header: (name: string, value: string) => void },
  next: () => Promise<void>,
) => {
  await next();
  c.header('cache-control', 'no-store');
};

/** Mount at /api/v1/orgs. The month's rated projection and the overage cap of one organization. */
export const orgOverageRoutes = createRouter();
orgOverageRoutes.use('/:id/billing/projection', noStore);
orgOverageRoutes.use('/:id/billing/overage-cap', noStore);

register(
  orgOverageRoutes,
  'billing',
  {
    method: 'get',
    path: '/{id}/billing/projection',
    summary: "Read the month so far, rated on the organization's plan",
    params: OverageParamsSchema,
    response: BillingProjectionSchema,
    codes: ['ORG_NOT_FOUND'],
    auth: { scope: 'billing:read', capability: 'billing:read' },
  },
  async (c) => {
    const { id } = c.req.valid('param');
    const ctx = serviceContext(c);
    const authority = await tenantAuthorityOf(ctx, authOf(c), id, 'billing:read');
    if (authority.orgId !== id) throw new ForbiddenError();
    return c.json(await readBillingProjection(ctx, id));
  },
);

register(
  orgOverageRoutes,
  'billing',
  {
    method: 'get',
    path: '/{id}/billing/overage-cap',
    summary: "Read the organization's overage cap and where the month stands against it",
    params: OverageParamsSchema,
    response: OverageCapSchema,
    codes: ['ORG_NOT_FOUND'],
    auth: { scope: 'billing:read', capability: 'billing:read' },
  },
  async (c) => {
    const { id } = c.req.valid('param');
    const ctx = serviceContext(c);
    const authority = await tenantAuthorityOf(ctx, authOf(c), id, 'billing:read');
    if (authority.orgId !== id) throw new ForbiddenError();
    return c.json(await readOverageCap(ctx, id));
  },
);

register(
  orgOverageRoutes,
  'billing',
  {
    method: 'put',
    path: '/{id}/billing/overage-cap',
    summary: "Set the organization's overage cap and alerts",
    params: OverageParamsSchema,
    body: SetOverageCapSchema,
    response: OverageCapSchema,
    codes: ['ORG_NOT_FOUND'],
    auth: { scope: 'billing:write', capability: 'billing:manage', money: true },
  },
  async (c) => {
    const { id } = c.req.valid('param');
    const ctx = serviceContext(c);
    const authority = await tenantAuthorityOf(ctx, authOf(c), id, 'billing:manage');
    if (authority.orgId !== id) throw new ForbiddenError();
    return c.json(await setOverageCap(ctx, requestActor(c), authority, c.req.valid('json')));
  },
);
