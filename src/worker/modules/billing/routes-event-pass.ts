import {
  EventPassCreateSchema,
  EventPassParamsSchema,
  EventPassSchema,
  OrgIdParamsSchema,
} from '../../../shared/contracts/billing-purchases.ts';
import { platformActorOf } from '../../platform/actor.ts';
import { BadRequestError, NotFoundError } from '../../platform/errors.ts';
import { idempotencyKeyHeader, idempotentJson, principalOf } from '../../platform/idempotency.ts';
import { createRouter, register } from '../../platform/openapi.ts';
import { assertKeyMayReadOrg } from '../../platform/repo-own-personal.ts';
import { serviceContext } from '../../platform/service-context.ts';
import { requestActor } from '../audit/http.ts';
import { authOf, tenantAuthorityOf } from '../passes/http.ts';
import { createEventPass, readEventPass, startPass } from './service-event-pass.ts';

const CODES = ['ORG_NOT_FOUND', 'EVENT_PASS_NOT_FOUND'] as const;

/** Mount at /api/v1/orgs. */
export const orgEventPassRoutes = createRouter();

register(
  orgEventPassRoutes,
  'billing',
  {
    method: 'post',
    path: '/{id}/billing/event-passes',
    summary: 'Buy an event pass: a size, its templates and up to 10 door days (Idempotency-Key)',
    params: OrgIdParamsSchema,
    body: EventPassCreateSchema,
    response: EventPassSchema,
    status: 201,
    codes: [
      ...CODES,
      'EVENT_PASS_NOT_SOLD',
      'TEMPLATE_NOT_FOUND',
      'PREVIEW_CHANGED',
      'IDEMPOTENCY_KEY_REQUIRED',
    ],
    auth: { scope: 'billing:write', capability: 'billing:manage', money: true },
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
      () => createEventPass(ctx, requestActor(c), authority, body, key),
    );
  },
);

register(
  orgEventPassRoutes,
  'billing',
  {
    method: 'get',
    path: '/{id}/billing/event-passes/{pid}',
    summary: 'An event pass: its templates, door days and charge',
    params: EventPassParamsSchema,
    response: EventPassSchema,
    codes: [...CODES],
    auth: { scope: 'billing:read', capability: 'billing:read' },
  },
  async (c) => {
    const { id, pid } = c.req.valid('param');
    const ctx = serviceContext(c);
    await tenantAuthorityOf(ctx, authOf(c), id, 'billing:read');
    return c.json(await readEventPass(ctx, id, pid));
  },
);

/** Mount at /api/v1/platform. */
export const platformEventPassRoutes = createRouter();

register(
  platformEventPassRoutes,
  'billing',
  {
    method: 'post',
    path: '/orgs/{id}/billing/event-passes/{pid}/start',
    summary: 'Start a pending event pass on terms',
    params: EventPassParamsSchema,
    response: EventPassSchema,
    codes: [...CODES, 'EVENT_PASS_STARTED', 'BILLING_CHANGED'],
    auth: { platform: 'platform:billing', key: true, money: true },
  },
  async (c) => {
    const { id, pid } = c.req.valid('param');
    await assertKeyMayReadOrg(
      serviceContext(c),
      c.var.auth,
      id,
      () => new NotFoundError('Event pass not found.', 'EVENT_PASS_NOT_FOUND'),
    );
    return c.json(
      await startPass(
        serviceContext(c),
        requestActor(c),
        platformActorOf(c, { scope: 'platform:billing' }),
        id,
        pid,
      ),
    );
  },
);
