import {
  BillingCreditCreateSchema,
  BillingCreditListQuerySchema,
  BillingCreditListSchema,
  BillingCreditParamsSchema,
  BillingCreditSchema,
} from '../../../shared/contracts/billing-credits.ts';
import {
  CreditRevokeBodySchema,
  CreditRevokeParamsSchema,
} from '../../../shared/contracts/billing-statement-actions.ts';
import { platformActorOf } from '../../platform/actor.ts';
import { BadRequestError, NotFoundError } from '../../platform/errors.ts';
import { idempotencyKeyHeader, idempotentJson, principalOf } from '../../platform/idempotency.ts';
import { createRouter, register } from '../../platform/openapi.ts';
import { assertKeyMayReadOrg, keyOrgNotFound } from '../../platform/repo-own-personal.ts';
import { serviceContext } from '../../platform/service-context.ts';
import { requireNotPersonal } from '../orgs/personal-guard.ts';
import { authOf } from '../passes/http.ts';
import { createCredit, listOrgCredits, revokeCredit } from './service-credits.ts';

/** Mount at /api/v1/platform. */
export const platformCreditRoutes = createRouter();

register(
  platformCreditRoutes,
  'billing',
  {
    method: 'post',
    path: '/orgs/{id}/billing/credits',
    // Recording a credit changes what an org pays, so it carries the money flag.
    summary: 'Record a USD credit on an organization (Idempotency-Key)',
    params: BillingCreditParamsSchema,
    body: BillingCreditCreateSchema,
    response: BillingCreditSchema,
    status: 201,
    codes: [
      'ORG_NOT_FOUND',
      'ORG_PERSONAL',
      'BILLING_ACCOUNT_CLOSED',
      'CREDIT_CURRENCY',
      'CREDIT_EXPIRY_RANGE',
      'IDEMPOTENCY_KEY_REQUIRED',
      'IDEMPOTENCY_IN_PROGRESS',
    ],
    auth: { platform: 'platform:billing', key: true, money: true },
  },
  async (c) => {
    const { id } = c.req.valid('param');
    const body = c.req.valid('json');
    const ctx = serviceContext(c);
    const key = idempotencyKeyHeader(c.req.header('idempotency-key'));
    if (!key) throw new BadRequestError('Send an Idempotency-Key.', 'IDEMPOTENCY_KEY_REQUIRED');
    await assertKeyMayReadOrg(ctx, c.var.auth, id, keyOrgNotFound);
    await requireNotPersonal(c.env.DB, id);
    const admin = platformActorOf(c, { scope: 'platform:billing' });
    return idempotentJson(
      c,
      ctx,
      { orgId: id, mode: 'live', principal: principalOf(authOf(c)), body },
      201,
      () => createCredit(ctx, admin, id, body, key),
    );
  },
);

register(
  platformCreditRoutes,
  'billing',
  {
    method: 'get',
    path: '/orgs/{id}/billing/credits',
    summary: "List an organization's credits, newest first",
    params: BillingCreditParamsSchema,
    query: BillingCreditListQuerySchema,
    response: BillingCreditListSchema,
    codes: ['ORG_NOT_FOUND'],
    auth: { platform: 'platform:billing', key: true },
  },
  async (c) => {
    const { id } = c.req.valid('param');
    const ctx = serviceContext(c);
    await assertKeyMayReadOrg(ctx, c.var.auth, id, keyOrgNotFound);
    return c.json(await listOrgCredits(ctx, id, c.req.valid('query')));
  },
);

register(
  platformCreditRoutes,
  'billing',
  {
    method: 'post',
    path: '/orgs/{id}/billing/credits/{creditId}/revoke',
    summary: 'Revoke a credit: its remaining balance goes to zero (Idempotency-Key)',
    params: CreditRevokeParamsSchema,
    body: CreditRevokeBodySchema,
    response: BillingCreditSchema,
    codes: [
      'CREDIT_NOT_FOUND',
      'CREDIT_REVOKED',
      'CREDIT_CONFLICT',
      'ORG_PERSONAL',
      'IDEMPOTENCY_KEY_REQUIRED',
      'IDEMPOTENCY_IN_PROGRESS',
    ],
    auth: { platform: 'platform:billing', key: true, money: true },
  },
  async (c) => {
    const { id, creditId } = c.req.valid('param');
    const body = c.req.valid('json');
    const ctx = serviceContext(c);
    if (!idempotencyKeyHeader(c.req.header('idempotency-key')))
      throw new BadRequestError('Send an Idempotency-Key.', 'IDEMPOTENCY_KEY_REQUIRED');
    await assertKeyMayReadOrg(
      ctx,
      c.var.auth,
      id,
      () => new NotFoundError('Credit not found.', 'CREDIT_NOT_FOUND'),
    );
    await requireNotPersonal(c.env.DB, id);
    const admin = platformActorOf(c, { scope: 'platform:billing' });
    return idempotentJson(
      c,
      ctx,
      { orgId: id, mode: 'live', principal: principalOf(authOf(c)), body },
      200,
      () => revokeCredit(ctx, admin, id, creditId),
    );
  },
);
