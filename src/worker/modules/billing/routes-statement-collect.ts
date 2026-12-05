import {
  PlatformStatementDetailSchema,
  StatementActionParamsSchema,
  StatementMarkFailedBodySchema,
  StatementMarkInvoicedBodySchema,
  StatementMarkPaidBodySchema,
  StatementRefundBodySchema,
  StatementWriteOffBodySchema,
} from '../../../shared/contracts/billing-statement-actions.ts';
import { platformActorOf } from '../../platform/actor.ts';
import { BadRequestError, NotFoundError } from '../../platform/errors.ts';
import { idempotencyKeyHeader, idempotentJson, principalOf } from '../../platform/idempotency.ts';
import { createRouter, register } from '../../platform/openapi.ts';
import { assertKeyMayReadOrg } from '../../platform/repo-own-personal.ts';
import { serviceContext } from '../../platform/service-context.ts';
import { authOf } from '../passes/http.ts';
import { statementOrg } from './repo-statement-reads.ts';
import {
  markFailed,
  markInvoiced,
  markPaid,
  refundStatement,
  writeOff,
} from './service-statement-collect.ts';

/** Mount at /api/v1/platform. */
export const platformStatementCollectRoutes = createRouter();

const MONEY = { platform: 'platform:billing', key: true, money: true } as const;
const CODES = [
  'STATEMENT_NOT_FOUND',
  'STATEMENT_CONFLICT',
  'STATEMENT_NOT_ACTIONABLE',
  'INVOICE_NOT_READY',
  'PROVIDER_REMOTE_STATE',
  'IDEMPOTENCY_KEY_REQUIRED',
  'IDEMPOTENCY_IN_PROGRESS',
] as const;

/** The org a statement belongs to, once the Idempotency-Key a money POST needs is present. */
async function moneyScope(c: Parameters<typeof serviceContext>[0], sid: string) {
  const key = idempotencyKeyHeader(c.req.header('idempotency-key'));
  if (!key) throw new BadRequestError('Send an Idempotency-Key.', 'IDEMPOTENCY_KEY_REQUIRED');
  const orgId = await statementOrg(c.env.DB, sid);
  const notFound = () => new NotFoundError('Statement not found.', 'STATEMENT_NOT_FOUND');
  if (!orgId) throw notFound();
  await assertKeyMayReadOrg(serviceContext(c), authOf(c), orgId, notFound);
  return orgId;
}

register(
  platformStatementCollectRoutes,
  'billing',
  {
    method: 'post',
    path: '/billing/statements/{sid}/mark-invoiced',
    summary: 'Record that the invoice was issued, with its number and due date (Idempotency-Key)',
    params: StatementActionParamsSchema,
    body: StatementMarkInvoicedBodySchema,
    response: PlatformStatementDetailSchema,
    codes: [...CODES, 'INVOICE_NUMBER_TAKEN', 'STATEMENT_DATE_RANGE'],
    auth: MONEY,
  },
  async (c) => {
    const { sid } = c.req.valid('param');
    const body = c.req.valid('json');
    const ctx = serviceContext(c);
    const orgId = await moneyScope(c, sid);
    const admin = platformActorOf(c, { scope: 'platform:billing' });
    return idempotentJson(
      c,
      ctx,
      { orgId, mode: 'live', principal: principalOf(authOf(c)), body },
      200,
      () => markInvoiced(ctx, admin, orgId, sid, body),
    );
  },
);

register(
  platformStatementCollectRoutes,
  'billing',
  {
    method: 'post',
    path: '/billing/statements/{sid}/mark-paid',
    summary: 'Record the payment of an issued statement (Idempotency-Key)',
    params: StatementActionParamsSchema,
    body: StatementMarkPaidBodySchema,
    response: PlatformStatementDetailSchema,
    codes: [...CODES, 'PAYMENT_AMOUNT_MISMATCH', 'STATEMENT_DATE_RANGE'],
    auth: MONEY,
  },
  async (c) => {
    const { sid } = c.req.valid('param');
    const body = c.req.valid('json');
    const ctx = serviceContext(c);
    const orgId = await moneyScope(c, sid);
    const admin = platformActorOf(c, { scope: 'platform:billing' });
    return idempotentJson(
      c,
      ctx,
      { orgId, mode: 'live', principal: principalOf(authOf(c)), body },
      200,
      () => markPaid(ctx, admin, orgId, sid, body),
    );
  },
);

register(
  platformStatementCollectRoutes,
  'billing',
  {
    method: 'post',
    path: '/billing/statements/{sid}/mark-failed',
    summary: 'Record a failed collection attempt (Idempotency-Key)',
    params: StatementActionParamsSchema,
    body: StatementMarkFailedBodySchema,
    response: PlatformStatementDetailSchema,
    codes: [...CODES, 'STATEMENT_DATE_RANGE'],
    auth: MONEY,
  },
  async (c) => {
    const { sid } = c.req.valid('param');
    const body = c.req.valid('json');
    const ctx = serviceContext(c);
    const orgId = await moneyScope(c, sid);
    const admin = platformActorOf(c, { scope: 'platform:billing' });
    return idempotentJson(
      c,
      ctx,
      { orgId, mode: 'live', principal: principalOf(authOf(c)), body },
      200,
      () => markFailed(ctx, admin, orgId, sid, body),
    );
  },
);

register(
  platformStatementCollectRoutes,
  'billing',
  {
    method: 'post',
    path: '/billing/statements/{sid}/write-off',
    summary: 'Write off an issued statement as uncollectible (Idempotency-Key)',
    params: StatementActionParamsSchema,
    body: StatementWriteOffBodySchema,
    response: PlatformStatementDetailSchema,
    codes: [...CODES],
    auth: MONEY,
  },
  async (c) => {
    const { sid } = c.req.valid('param');
    const body = c.req.valid('json');
    const ctx = serviceContext(c);
    const orgId = await moneyScope(c, sid);
    const admin = platformActorOf(c, { scope: 'platform:billing' });
    return idempotentJson(
      c,
      ctx,
      { orgId, mode: 'live', principal: principalOf(authOf(c)), body },
      200,
      () => writeOff(ctx, admin, orgId, sid, body),
    );
  },
);

register(
  platformStatementCollectRoutes,
  'billing',
  {
    method: 'post',
    path: '/billing/statements/{sid}/refund',
    summary: 'Refund all or part of a payment (Idempotency-Key)',
    params: StatementActionParamsSchema,
    body: StatementRefundBodySchema,
    response: PlatformStatementDetailSchema,
    codes: [...CODES, 'REFUND_EXCEEDS_PAYMENT', 'STATEMENT_DATE_RANGE'],
    auth: MONEY,
  },
  async (c) => {
    const { sid } = c.req.valid('param');
    const body = c.req.valid('json');
    const ctx = serviceContext(c);
    const orgId = await moneyScope(c, sid);
    const admin = platformActorOf(c, { scope: 'platform:billing' });
    return idempotentJson(
      c,
      ctx,
      { orgId, mode: 'live', principal: principalOf(authOf(c)), body },
      200,
      () => refundStatement(ctx, admin, orgId, sid, body),
    );
  },
);
