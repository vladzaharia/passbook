import {
  UsageDailyQuerySchema,
  UsageDailySchema,
  UsageParamsSchema,
  UsageQuerySchema,
  UsageSchema,
} from '../../../shared/contracts/usage.ts';
import { type AuthContext, modeOf } from '../../platform/auth.ts';
import { ForbiddenError, NotFoundError } from '../../platform/errors.ts';
import { createRouter, register } from '../../platform/openapi.ts';
import { assertKeyMayReadOrg, keyOrgNotFound } from '../../platform/repo-own-personal.ts';
import { type ServiceContext, serviceContext } from '../../platform/service-context.ts';
import { authOf, tenantAuthorityOf } from '../passes/http.ts';
import { readUsage, readUsageDaily } from './read.ts';

/** Mount at /api/v1/orgs, ahead of the session-only org routes. */
export const usageRoutes = createRouter();
/** Mount at /api/v1/platform: a platform admin, or a Platform key (platform:read on a GET). */
export const usagePlatformRoutes = createRouter();

const noStore = async (
  c: { header: (n: string, v: string) => void },
  next: () => Promise<void>,
) => {
  await next();
  c.header('cache-control', 'no-store');
};
usageRoutes.use('/:id/usage', noStore);
usageRoutes.use('/:id/usage/daily', noStore);
usagePlatformRoutes.use('/orgs/:id/usage', noStore);
usagePlatformRoutes.use('/orgs/:id/usage/daily', noStore);

/** Another org's id answers 404, as an unknown one does: a key cannot tell them apart. */
async function authorize(ctx: ServiceContext, auth: AuthContext, orgId: string): Promise<void> {
  try {
    await tenantAuthorityOf(ctx, auth, orgId, 'org:read');
  } catch (error) {
    if (error instanceof ForbiddenError)
      throw new NotFoundError('Organization not found.', 'ORG_NOT_FOUND');
    throw error;
  }
}

const TENANT = { scope: 'org:read', capability: 'org:read' } as const;
const PLATFORM = { platform: 'platform:orgs', key: true } as const;
const ERRORS = ['ORG_NOT_FOUND', 'USAGE_PERIOD_NOT_FOUND'] as const;

register(
  usageRoutes,
  'usage',
  {
    method: 'get',
    path: '/{id}/usage',
    summary: "An organization's usage for a period, in its time zone",
    params: UsageParamsSchema,
    query: UsageQuerySchema,
    response: UsageSchema,
    auth: TENANT,
    codes: [...ERRORS],
  },
  async (c) => {
    const ctx = serviceContext(c);
    const auth = authOf(c);
    const { id } = c.req.valid('param');
    await authorize(ctx, auth, id);
    return c.json(await readUsage(ctx, id, c.req.valid('query').period, modeOf(auth)));
  },
);

register(
  usageRoutes,
  'usage',
  {
    method: 'get',
    path: '/{id}/usage/daily',
    summary: "One meter's usage per local day of a period",
    params: UsageParamsSchema,
    query: UsageDailyQuerySchema,
    response: UsageDailySchema,
    auth: TENANT,
    codes: [...ERRORS],
  },
  async (c) => {
    const ctx = serviceContext(c);
    const auth = authOf(c);
    const { id } = c.req.valid('param');
    await authorize(ctx, auth, id);
    const { meter, period } = c.req.valid('query');
    return c.json(await readUsageDaily(ctx, id, meter, period, modeOf(auth)));
  },
);

register(
  usagePlatformRoutes,
  'usage',
  {
    method: 'get',
    path: '/orgs/{id}/usage',
    summary: "Read any organization's usage for a period (Live)",
    params: UsageParamsSchema,
    query: UsageQuerySchema,
    response: UsageSchema,
    auth: PLATFORM,
    codes: [...ERRORS],
  },
  async (c) => {
    const ctx = serviceContext(c);
    const { id } = c.req.valid('param');
    await assertKeyMayReadOrg(ctx, c.var.auth, id, keyOrgNotFound);
    return c.json(await readUsage(ctx, id, c.req.valid('query').period, 'live'));
  },
);

register(
  usagePlatformRoutes,
  'usage',
  {
    method: 'get',
    path: '/orgs/{id}/usage/daily',
    summary: "Read any organization's per-day usage of one meter (Live)",
    params: UsageParamsSchema,
    query: UsageDailyQuerySchema,
    response: UsageDailySchema,
    auth: PLATFORM,
    codes: [...ERRORS],
  },
  async (c) => {
    const ctx = serviceContext(c);
    const { id } = c.req.valid('param');
    await assertKeyMayReadOrg(ctx, c.var.auth, id, keyOrgNotFound);
    const { meter, period } = c.req.valid('query');
    return c.json(await readUsageDaily(ctx, id, meter, period, 'live'));
  },
);
