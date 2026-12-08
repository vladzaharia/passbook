import {
  IdSchema,
  MetricsOverviewSchema,
  MetricsQuerySchema,
  OrgActivitySchema,
} from '../../../shared/contracts/index.ts';
import { type AuthContext, modeFromRequest } from '../../platform/auth.ts';
import { requireEntitled } from '../../platform/entitlements.ts';
import { ForbiddenError, NotFoundError, UnauthenticatedError } from '../../platform/errors.ts';
import { createRouter, guard, register } from '../../platform/openapi.ts';
import { serviceContext } from '../../platform/service-context.ts';
import { getOrgAccess } from '../orgs/access.ts';
import { orgActorOf } from '../orgs/org-actor.ts';
import { getOrgActivity } from './activity.ts';
import { templateUsableByOrg } from './repo.ts';
import { getOverview } from './service.ts';

const TenantMetricsQuerySchema = MetricsQuerySchema.extend({ orgId: IdSchema });

/** Tenant metrics are for readers of the org and its passes; anything else is not found. */
async function requireMetricsReader(
  ctx: ReturnType<typeof serviceContext>,
  auth: AuthContext | undefined,
  orgId: string,
): Promise<void> {
  if (auth?.kind !== 'session') throw new UnauthenticatedError();
  const membership = await getOrgAccess(ctx, orgActorOf(auth), orgId).catch((error: unknown) => {
    if (error instanceof ForbiddenError) return null;
    throw error;
  });
  if (
    !membership?.capabilities.includes('org:read') ||
    !membership.capabilities.includes('passes:read')
  ) {
    throw new NotFoundError('Metrics not found.', 'METRICS_NOT_FOUND');
  }
}

export const metricsRoutes = createRouter();
// Not `requireConsoleSession`: a guard refuses an org sign-on session before the route declares it. Registered
// routes check their own caller; this keeps an anonymous request to an unknown path a 401, as before.
guard(metricsRoutes, async (c, next) => {
  if (!c.req.header('authorization') && !c.req.header('cookie')) throw new UnauthenticatedError();
  await next();
});
register(
  metricsRoutes,
  'metrics',
  {
    method: 'get',
    path: '/overview',
    auth: { human: true, requestMode: true, orgSso: 'scoped' },
    summary: 'Organization overview metrics',
    query: TenantMetricsQuerySchema,
    response: MetricsOverviewSchema,
  },
  async (c) => {
    const ctx = serviceContext(c);
    const query = c.req.valid('query');
    const auth = c.var.auth;
    if (auth?.kind !== 'session') throw new UnauthenticatedError();
    const membership = await getOrgAccess(ctx, orgActorOf(auth), query.orgId).catch(
      (error: unknown) => {
        if (error instanceof ForbiddenError) return null;
        throw error;
      },
    );
    if (
      !membership?.capabilities.includes('org:read') ||
      !membership.capabilities.includes('passes:read')
    ) {
      throw new NotFoundError('Metrics not found.', 'METRICS_NOT_FOUND');
    }
    if (
      query.templateId &&
      !(await templateUsableByOrg(ctx.env.DB, query.templateId, query.orgId))
    ) {
      throw new NotFoundError('Metrics not found.', 'METRICS_NOT_FOUND');
    }
    return c.json(await getOverview(ctx, query, modeFromRequest(c), 'tenant'));
  },
);

register(
  metricsRoutes,
  'metrics',
  {
    method: 'get',
    path: '/activity',
    auth: { human: true, requestMode: true, orgSso: 'scoped' },
    summary: 'Organization activity by template',
    query: MetricsQuerySchema.extend({ orgId: IdSchema }).omit({ templateId: true }),
    response: OrgActivitySchema,
  },
  async (c) => {
    const ctx = serviceContext(c);
    const query = c.req.valid('query');
    await requireMetricsReader(ctx, c.var.auth, query.orgId);
    // The overview reads 24h and 7d on every plan; only the longer range is a full report.
    if (query.range === '30d') await requireEntitled(ctx, query.orgId, 'reports.full');
    return c.json(await getOrgActivity(ctx, query, modeFromRequest(c)));
  },
);
