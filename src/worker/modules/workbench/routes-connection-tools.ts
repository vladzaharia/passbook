import { OpSchema } from '../../../shared/contracts/connections-ops.ts';
import {
  DeliverySchema,
  OAuthRunBodySchema,
  OAuthRunSchema,
  ReplayBodySchema,
  RetryOpBodySchema,
  SampleBodySchema,
  ToolConnectionListSchema,
  ToolConnectionQuerySchema,
  ToolConnectionScopedQuerySchema,
  ToolLinkListSchema,
  ToolOpListSchema,
} from '../../../shared/contracts/workbench-connection-tools.ts';
import { connectors } from '../../connectors/registry.ts';
import { modeOf } from '../../platform/auth.ts';
import { actorOf } from '../../platform/context.ts';
import { BadRequestError } from '../../platform/errors.ts';
import { workbenchTestOnly } from '../../platform/errors-denial.ts';
import { createRouter, register } from '../../platform/openapi.ts';
import { serviceContext } from '../../platform/service-context.ts';
import { authOf, orgIdOf, tenantAuthorityOf } from '../passes/http.ts';
import {
  connectionLinks,
  connectionOps,
  ownedConnection,
  replayDelivery,
  retryOp,
  sendSample,
  toolConnections,
} from './connection-tools.ts';
import { runOAuthMock } from './connection-tools-oauth.ts';

type C = Parameters<typeof authOf>[0];

/** The tools send test traffic: a Live caller is refused (`WORKBENCH_TEST_ONLY`), a token's org must be its own. */
async function admit(
  c: C,
  named: string | undefined,
  capability: 'integrations:read' | 'integrations:manage' = 'integrations:read',
): Promise<string> {
  const auth = authOf(c);
  if (modeOf(auth) !== 'test') throw workbenchTestOnly('Connection tools work in Test only.');
  const orgId = orgIdOf(auth, named);
  await tenantAuthorityOf(serviceContext(c), auth, orgId, capability);
  return orgId;
}

/** Mount at /api/v1/workbench/connection-tools. The org's own connections; Live is refused. */
export const connectionToolRoutes = createRouter();
connectionToolRoutes.use('*', async (c, next) => {
  await next();
  c.header('cache-control', 'no-store');
});

const READ = { scope: 'connections:read', capability: 'integrations:read' } as const;
const WRITE = { scope: 'connections:write', capability: 'integrations:manage' } as const;

register(
  connectionToolRoutes,
  'workbench',
  {
    method: 'get',
    path: '/connections',
    summary: 'Connections the tools can run against',
    operationId: 'workbench.listConnectionTools',
    auth: READ,
    query: ToolConnectionQuerySchema,
    response: ToolConnectionListSchema,
  },
  async (c) => {
    const orgId = await admit(c, c.req.valid('query').orgId);
    return c.json({ items: await toolConnections(serviceContext(c), orgId) });
  },
);

register(
  connectionToolRoutes,
  'workbench',
  {
    method: 'get',
    path: '/links',
    summary: 'Links of a connection',
    operationId: 'workbench.listConnectionToolLinks',
    auth: READ,
    query: ToolConnectionScopedQuerySchema,
    response: ToolLinkListSchema,
  },
  async (c) => {
    const q = c.req.valid('query');
    const orgId = await admit(c, q.orgId);
    return c.json({ items: await connectionLinks(serviceContext(c), orgId, q.connection) });
  },
);

register(
  connectionToolRoutes,
  'workbench',
  {
    method: 'get',
    path: '/ops',
    summary: 'Outbound operations of a connection',
    operationId: 'workbench.listConnectionToolOps',
    auth: READ,
    query: ToolConnectionScopedQuerySchema,
    response: ToolOpListSchema,
  },
  async (c) => {
    const q = c.req.valid('query');
    const orgId = await admit(c, q.orgId);
    return c.json({ items: await connectionOps(serviceContext(c), orgId, q.connection) });
  },
);

register(
  connectionToolRoutes,
  'workbench',
  {
    method: 'post',
    path: '/ops/retry',
    summary: 'Retry a dead outbound operation',
    operationId: 'workbench.retryConnectionToolOp',
    auth: WRITE,
    body: RetryOpBodySchema,
    response: OpSchema,
  },
  async (c) => {
    const b = c.req.valid('json');
    const orgId = await admit(c, b.orgId, 'integrations:manage');
    return c.json(
      await retryOp(serviceContext(c), actorOf(c.var.auth), orgId, b.connection, b.opId),
    );
  },
);

register(
  connectionToolRoutes,
  'workbench',
  {
    method: 'post',
    path: '/sample',
    summary: "Send a signed sample webhook through the connection's ingest handler",
    operationId: 'workbench.sendConnectionToolSample',
    auth: WRITE,
    body: SampleBodySchema,
    response: DeliverySchema,
  },
  async (c) => {
    const { orgId: named, ...b } = c.req.valid('json');
    const orgId = await admit(c, named, 'integrations:manage');
    return c.json(await sendSample(serviceContext(c), orgId, b));
  },
);

register(
  connectionToolRoutes,
  'workbench',
  {
    method: 'post',
    path: '/replay',
    summary: 'Send a delivery again, correctly signed',
    operationId: 'workbench.replayConnectionToolDelivery',
    auth: WRITE,
    body: ReplayBodySchema,
    response: DeliverySchema,
  },
  async (c) => {
    const { orgId: named, ...b } = c.req.valid('json');
    const orgId = await admit(c, named, 'integrations:manage');
    return c.json(await replayDelivery(serviceContext(c), orgId, b));
  },
);

register(
  connectionToolRoutes,
  'workbench',
  {
    method: 'post',
    path: '/oauth',
    summary: 'Run the OAuth flow against the mock provider',
    operationId: 'workbench.runConnectionToolOAuth',
    auth: READ,
    body: OAuthRunBodySchema,
    response: OAuthRunSchema,
  },
  async (c) => {
    const b = c.req.valid('json');
    const orgId = await admit(c, b.orgId);
    const ctx = serviceContext(c);
    const conn = await ownedConnection(ctx, orgId, b.connection);
    if (connectors.get(conn.connectorType)?.capabilities.auth !== 'oauth2')
      throw new BadRequestError('This connection does not use OAuth.', 'NO_OAUTH');
    return c.json(runOAuthMock(ctx, b.outcome));
  },
);
