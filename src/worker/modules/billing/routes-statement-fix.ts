import {
  PlatformStatementDetailSchema,
  StatementActionParamsSchema,
  StatementReissueBodySchema,
  StatementVoidBodySchema,
} from '../../../shared/contracts/billing-statement-actions.ts';
import { platformActorOf } from '../../platform/actor.ts';
import { idempotentJson, principalOf } from '../../platform/idempotency.ts';
import { createRouter, register } from '../../platform/openapi.ts';
import { serviceContext } from '../../platform/service-context.ts';
import { authOf } from '../passes/http.ts';
import { moneyScope } from './routes-statements.ts';
import { reissueStatement, voidStatement } from './service-statement-fix.ts';

/** Mount at /api/v1/platform. */
export const platformStatementFixRoutes = createRouter();

const MONEY = { platform: 'platform:billing', key: true, money: true } as const;
const CODES = [
  'STATEMENT_NOT_FOUND',
  'STATEMENT_CONFLICT',
  'STATEMENT_NOT_ACTIONABLE',
  'STATEMENT_PAID',
  'IDEMPOTENCY_KEY_REQUIRED',
  'IDEMPOTENCY_IN_PROGRESS',
] as const;

register(
  platformStatementFixRoutes,
  'billing',
  {
    method: 'post',
    path: '/billing/statements/{sid}/void',
    summary: 'Void a statement that is not paid (Idempotency-Key)',
    params: StatementActionParamsSchema,
    body: StatementVoidBodySchema,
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
      () => voidStatement(ctx, admin, orgId, sid, body),
    );
  },
);

register(
  platformStatementFixRoutes,
  'billing',
  {
    method: 'post',
    path: '/billing/statements/{sid}/reissue',
    summary: 'Replace a statement that is not paid with a new rated one (Idempotency-Key)',
    params: StatementActionParamsSchema,
    body: StatementReissueBodySchema,
    response: PlatformStatementDetailSchema,
    codes: [...CODES, 'STATEMENT_REISSUED'],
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
      () => reissueStatement(ctx, admin, orgId, sid, body),
    );
  },
);
