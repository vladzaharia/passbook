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
import { modeOf } from '../../platform/auth.ts';
import { workbenchTestOnly } from '../../platform/errors-denial.ts';
import { createRouter, register } from '../../platform/openapi.ts';
import { serviceContext } from '../../platform/service-context.ts';
import { authOf, orgIdOf, tenantAuthorityOf } from '../passes/http.ts';
import {
  replayDelivery,
  retrySampleOp,
  runOAuthMock,
  sampleLinks,
  sampleOps,
  sendSample,
  toolConnections,
} from './connection-tools.ts';

type C = Parameters<typeof authOf>[0];

/** The tools send test traffic: a Live caller is refused (`WORKBENCH_TEST_ONLY`), a token's org must be its own. */
async function admit(c: C, named: string | undefined): Promise<string> {
  const auth = authOf(c);
  if (modeOf(auth) !== 'test') throw workbenchTestOnly('Connection tools work in Test only.');
  const orgId = orgIdOf(auth, named);
  await tenantAuthorityOf(serviceContext(c), auth, orgId, 'integrations:read');
  return orgId;
}

/** Mount at /api/v1/workbench/connection-tools. Test twins of connectors; no stored connection is read or written. */
export const connectionToolRoutes = createRouter();
connectionToolRoutes.use('*', async (c, next) => {
  await next();
  c.header('cache-control', 'no-store');
});

const READ = { scope: 'connections:read', capability: 'integrations:read' } as const;
const WRITE = { scope: 'connections:read', capability: 'integrations:read' } as const;

register(
  connectionToolRoutes,
  'workbench',
  {
    method: 'get',
    path: '/connections',
    summary: 'Test connections the tools can run against',
    operationId: 'workbench.listConnectionTools',
    auth: READ,
    query: ToolConnectionQuerySchema,
    response: ToolConnectionListSchema,
  },
  async (c) => {
    await admit(c, c.req.valid('query').orgId);
    return c.json({ items: toolConnections() });
  },
);

register(
  connectionToolRoutes,
  'workbench',
  {
    method: 'get',
    path: '/links',
    summary: 'Sample links of a Test connection',
    operationId: 'workbench.listConnectionToolLinks',
    auth: READ,
    query: ToolConnectionScopedQuerySchema,
    response: ToolLinkListSchema,
  },
  async (c) => {
    const q = c.req.valid('query');
    await admit(c, q.orgId);
    return c.json({ items: sampleLinks(serviceContext(c), q.connection) });
  },
);

register(
  connectionToolRoutes,
  'workbench',
  {
    method: 'get',
    path: '/ops',
    summary: 'Sample outbound operations of a Test connection',
    operationId: 'workbench.listConnectionToolOps',
    auth: READ,
    query: ToolConnectionScopedQuerySchema,
    response: ToolOpListSchema,
  },
  async (c) => {
    const q = c.req.valid('query');
    await admit(c, q.orgId);
    return c.json({ items: sampleOps(serviceContext(c), q.connection) });
  },
);

register(
  connectionToolRoutes,
  'workbench',
  {
    method: 'post',
    path: '/ops/retry',
    summary: 'Replay a sample outbound operation',
    operationId: 'workbench.retryConnectionToolOp',
    auth: WRITE,
    body: RetryOpBodySchema,
    response: OpSchema,
  },
  async (c) => {
    const b = c.req.valid('json');
    await admit(c, b.orgId);
    return c.json(retrySampleOp(serviceContext(c), b.connection, b.opId));
  },
);

register(
  connectionToolRoutes,
  'workbench',
  {
    method: 'post',
    path: '/sample',
    summary: 'Send a signed sample webhook through the real verifier; nothing is stored',
    operationId: 'workbench.sendConnectionToolSample',
    auth: WRITE,
    body: SampleBodySchema,
    response: DeliverySchema,
  },
  async (c) => {
    const { orgId: named, ...b } = c.req.valid('json');
    const orgId = await admit(c, named);
    return c.json(await sendSample(serviceContext(c), orgId, b));
  },
);

register(
  connectionToolRoutes,
  'workbench',
  {
    method: 'post',
    path: '/replay',
    summary: 'Replay a delivery with a fixed signature',
    operationId: 'workbench.replayConnectionToolDelivery',
    auth: WRITE,
    body: ReplayBodySchema,
    response: DeliverySchema,
  },
  async (c) => {
    const { orgId: named, ...b } = c.req.valid('json');
    const orgId = await admit(c, named);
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
    auth: WRITE,
    body: OAuthRunBodySchema,
    response: OAuthRunSchema,
  },
  async (c) => {
    const b = c.req.valid('json');
    await admit(c, b.orgId);
    return c.json(runOAuthMock(serviceContext(c), b.connection, b.outcome));
  },
);
