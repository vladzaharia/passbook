import { z } from 'zod';
import { IdParamSchema, IdSchema } from '../../../shared/contracts/common.ts';
import {
  AdminCreateDataRequestSchema,
  ApproveDataRequestSchema,
  DataRequestPageSchema,
  DataRequestQuerySchema,
  DataRequestSchema,
  DeclineDataRequestSchema,
  ExtendDataRequestSchema,
} from '../../../shared/contracts/data-requests.ts';
import { ReceiptFileSchema } from '../../../shared/contracts/retention.ts';
import { limitBody } from '../../platform/body-limit.ts';
import { createRouter, register } from '../../platform/openapi.ts';
import { STEP_UP_SECONDS } from '../../platform/sign-in-guard.ts';
import { authOf, orgIdOf, svc, tenantAuthorityOf } from '../passes/http.ts';
import {
  approveDataRequest,
  canSeeEmail,
  createDataRequest,
  dataRequestReceipt,
  declineDataRequest,
  extendDataRequest,
  getDataRequest,
  listDataRequests,
  withdrawDataRequest,
} from './service.ts';

/** Holder data requests, worked by an org: /api/v1/data-requests. Reads need `passes:read`, the rest `org:manage`. */
export const dataRequestRoutes = createRouter();
dataRequestRoutes.use('*', limitBody(16 * 1024));

const READ = { scope: 'data-requests:read', capability: 'passes:read' } as const;
const WRITE = { scope: 'data-requests:write', capability: 'org:manage' } as const;
const STEP_UP = { ...WRITE, stepUp: { maxAgeSec: STEP_UP_SECONDS } } as const;
const OrgQuery = z.object({ orgId: IdSchema.optional() });
const TAG = 'data requests';

const reader = async (c: Parameters<typeof authOf>[0], orgId: string | undefined) => {
  const ctx = svc(c);
  const auth = authOf(c);
  const org = orgIdOf(auth, orgId);
  await tenantAuthorityOf(ctx, auth, org, 'passes:read');
  return {
    ctx,
    org,
    showEmail: await canSeeEmail(() => tenantAuthorityOf(ctx, auth, org, 'org:manage')),
  };
};

const writer = async (c: Parameters<typeof authOf>[0], orgId: string | undefined) => {
  const ctx = svc(c);
  const auth = authOf(c);
  return { ctx, a: await tenantAuthorityOf(ctx, auth, orgIdOf(auth, orgId), 'org:manage') };
};

register(
  dataRequestRoutes,
  TAG,
  {
    method: 'get',
    path: '/',
    summary: 'List data requests',
    query: OrgQuery.extend(DataRequestQuerySchema.shape),
    response: DataRequestPageSchema,
    auth: READ,
  },
  async (c) => {
    const q = c.req.valid('query');
    const { ctx, org, showEmail } = await reader(c, q.orgId);
    return c.json(await listDataRequests(ctx, org, q.state, showEmail));
  },
);

register(
  dataRequestRoutes,
  TAG,
  {
    method: 'post',
    path: '/',
    summary: 'File a data request for a person',
    query: OrgQuery,
    body: AdminCreateDataRequestSchema,
    status: 201,
    response: DataRequestSchema,
    auth: STEP_UP,
  },
  async (c) => {
    const { ctx, a } = await writer(c, c.req.valid('query').orgId);
    return c.json(await createDataRequest(ctx, a, c.req.valid('json')), 201);
  },
);

register(
  dataRequestRoutes,
  TAG,
  {
    method: 'get',
    path: '/{id}',
    summary: 'Read a data request',
    params: IdParamSchema,
    query: OrgQuery,
    response: DataRequestSchema,
    auth: READ,
  },
  async (c) => {
    const { ctx, org, showEmail } = await reader(c, c.req.valid('query').orgId);
    return c.json(await getDataRequest(ctx, org, c.req.valid('param').id, showEmail));
  },
);

register(
  dataRequestRoutes,
  TAG,
  {
    method: 'post',
    path: '/{id}/approve',
    summary: 'Approve a data request: erasure starts, an export is written',
    params: IdParamSchema,
    query: OrgQuery,
    body: ApproveDataRequestSchema,
    response: DataRequestSchema,
    auth: STEP_UP,
  },
  async (c) => {
    const { ctx, a } = await writer(c, c.req.valid('query').orgId);
    return c.json(
      await approveDataRequest(ctx, a, c.req.valid('param').id, c.req.valid('json').rowVersion),
    );
  },
);

register(
  dataRequestRoutes,
  TAG,
  {
    method: 'post',
    path: '/{id}/decline',
    summary: 'Decline an open data request with a reason',
    params: IdParamSchema,
    query: OrgQuery,
    body: DeclineDataRequestSchema,
    response: DataRequestSchema,
    auth: STEP_UP,
  },
  async (c) => {
    const { ctx, a } = await writer(c, c.req.valid('query').orgId);
    return c.json(await declineDataRequest(ctx, a, c.req.valid('param').id, c.req.valid('json')));
  },
);

register(
  dataRequestRoutes,
  TAG,
  {
    method: 'post',
    path: '/{id}/extend',
    summary: 'Extend the due date, once',
    params: IdParamSchema,
    query: OrgQuery,
    body: ExtendDataRequestSchema,
    response: DataRequestSchema,
    auth: STEP_UP,
  },
  async (c) => {
    const { ctx, a } = await writer(c, c.req.valid('query').orgId);
    return c.json(await extendDataRequest(ctx, a, c.req.valid('param').id, c.req.valid('json')));
  },
);

register(
  dataRequestRoutes,
  TAG,
  {
    method: 'post',
    path: '/{id}/withdraw',
    summary: 'Withdraw an open data request, or an erasure still inside its grace',
    params: IdParamSchema,
    query: OrgQuery,
    response: DataRequestSchema,
    auth: STEP_UP,
  },
  async (c) => {
    const { ctx, a } = await writer(c, c.req.valid('query').orgId);
    return c.json(await withdrawDataRequest(ctx, a, c.req.valid('param').id));
  },
);

register(
  dataRequestRoutes,
  TAG,
  {
    method: 'get',
    path: '/{id}/receipt',
    summary: 'The retention receipt of an erased request',
    params: IdParamSchema,
    query: OrgQuery,
    response: ReceiptFileSchema,
    auth: READ,
  },
  async (c) => {
    const { ctx, org } = await reader(c, c.req.valid('query').orgId);
    return c.json(await dataRequestReceipt(ctx, org, c.req.valid('param').id));
  },
);
