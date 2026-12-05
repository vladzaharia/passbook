import {
  PlatformStatementDetailSchema,
  PlatformStatementListQuerySchema,
  PlatformStatementListSchema,
  StatementActionParamsSchema,
  StatementApproveBodySchema,
  StatementIssueBodySchema,
  StatementRerateBodySchema,
  StatementRerateResultSchema,
} from '../../../shared/contracts/billing-statement-actions.ts';
import { platformActorOf } from '../../platform/actor.ts';
import { BadRequestError, NotFoundError } from '../../platform/errors.ts';
import { idempotencyKeyHeader, idempotentJson, principalOf } from '../../platform/idempotency.ts';
import { createRouter, register } from '../../platform/openapi.ts';
import { assertKeyMayReadOrg } from '../../platform/repo-own-personal.ts';
import { serviceContext } from '../../platform/service-context.ts';
import { authOf } from '../passes/http.ts';
import { statementOrg } from './repo-statement-reads.ts';
import { issueStatement } from './service-statement-issue.ts';
import { listStatements, statementDetail } from './service-statement-reads.ts';
import { approveStatement, rerateStatementNow } from './service-statement-review.ts';

/** Mount at /api/v1/platform. */
export const platformStatementRoutes = createRouter();

const statementNotFound = () => new NotFoundError('Statement not found.', 'STATEMENT_NOT_FOUND');

const AUTH = { platform: 'platform:billing', key: true } as const;
const MONEY = { ...AUTH, money: true } as const;
const ACTION_CODES = [
  'STATEMENT_NOT_FOUND',
  'STATEMENT_CONFLICT',
  'STATEMENT_NOT_ACTIONABLE',
  'IDEMPOTENCY_KEY_REQUIRED',
  'IDEMPOTENCY_IN_PROGRESS',
] as const;

register(
  platformStatementRoutes,
  'billing',
  {
    method: 'get',
    path: '/billing/statements',
    summary: 'List statements across organizations, newest first',
    query: PlatformStatementListQuerySchema,
    response: PlatformStatementListSchema,
    auth: AUTH,
  },
  async (c) => {
    const auth = authOf(c);
    const forKey = auth.kind === 'api_key' && auth.orgId === null;
    return c.json(await listStatements(serviceContext(c), { ...c.req.valid('query'), forKey }));
  },
);

register(
  platformStatementRoutes,
  'billing',
  {
    method: 'get',
    path: '/billing/statements/{sid}',
    summary: 'Retrieve a statement with its lines, invoice, payments and allowed actions',
    params: StatementActionParamsSchema,
    response: PlatformStatementDetailSchema,
    codes: ['STATEMENT_NOT_FOUND'],
    auth: AUTH,
  },
  async (c) => {
    const ctx = serviceContext(c);
    const orgId = await statementOrg(c.env.DB, c.req.valid('param').sid);
    if (!orgId) throw statementNotFound();
    await assertKeyMayReadOrg(ctx, authOf(c), orgId, statementNotFound);
    return c.json(await statementDetail(ctx, orgId, c.req.valid('param').sid));
  },
);

/** The org a statement belongs to, the key's scope, and the Idempotency-Key a money POST needs. */
export async function moneyScope(c: Parameters<typeof serviceContext>[0], sid: string) {
  const key = idempotencyKeyHeader(c.req.header('idempotency-key'));
  if (!key) throw new BadRequestError('Send an Idempotency-Key.', 'IDEMPOTENCY_KEY_REQUIRED');
  const orgId = await statementOrg(c.env.DB, sid);
  if (!orgId) throw statementNotFound();
  await assertKeyMayReadOrg(serviceContext(c), authOf(c), orgId, statementNotFound);
  return orgId;
}

register(
  platformStatementRoutes,
  'billing',
  {
    method: 'post',
    path: '/billing/statements/{sid}/approve',
    summary: 'Approve a rated statement (Idempotency-Key)',
    params: StatementActionParamsSchema,
    body: StatementApproveBodySchema,
    response: PlatformStatementDetailSchema,
    codes: [...ACTION_CODES, 'STATEMENT_RERATED'],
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
      () => approveStatement(ctx, admin, orgId, sid, body),
    );
  },
);

register(
  platformStatementRoutes,
  'billing',
  {
    method: 'post',
    path: '/billing/statements/{sid}/rerate',
    summary: 'Re-rate a rated period statement on current data (Idempotency-Key)',
    params: StatementActionParamsSchema,
    body: StatementRerateBodySchema,
    response: StatementRerateResultSchema,
    codes: [...ACTION_CODES],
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
      () => rerateStatementNow(ctx, admin, orgId, sid, body),
    );
  },
);

register(
  platformStatementRoutes,
  'billing',
  {
    method: 'post',
    path: '/billing/statements/{sid}/issue',
    summary: 'Issue an approved statement (Idempotency-Key)',
    params: StatementActionParamsSchema,
    body: StatementIssueBodySchema,
    response: PlatformStatementDetailSchema,
    codes: [...ACTION_CODES],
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
      () => issueStatement(ctx, admin, orgId, sid, body),
    );
  },
);
