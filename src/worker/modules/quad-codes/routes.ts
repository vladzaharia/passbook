import { OrgIdParamSchema } from '../../../shared/contracts/identities.ts';
import { QuadResetReadSchema, QuadResetStatusSchema } from '../../../shared/contracts/quad-code.ts';
import { modeOf } from '../../platform/auth.ts';
import { createRouter, register } from '../../platform/openapi.ts';
import { serviceContext } from '../../platform/service-context.ts';
import { requestActor } from '../audit/http.ts';
import { assertOrgBoundKey } from '../orgs/pass-setup-write.ts';
import { authOf, tenantAuthorityOf } from '../passes/http.ts';
import { readQuadReset, startQuadReset } from './reset.ts';

/** Mount at /api/v1/orgs. A key starts a reset with `scanning:admin`; the mode is the caller's own. */
export const quadCodesRoutes = createRouter();

const READ = { scope: ['org:read'], capability: 'org:read' } as const;
const WRITE = { scope: ['scanning:admin'], capability: 'org:manage' } as const;

register(
  quadCodesRoutes,
  'quad-codes',
  {
    method: 'post',
    operationId: 'quad-codes.resetQuadCodes',
    path: '/{orgId}/quad-codes/reset',
    summary:
      'Give every pass of the mode a new QuadCode and every device a new offline key; wallet passes update. Print and guest codes stay',
    params: OrgIdParamSchema,
    status: 202,
    response: QuadResetStatusSchema,
    auth: WRITE,
    codes: ['QUAD_RESET_RUNNING', 'QUAD_RESET_COOLDOWN'],
  },
  async (c) => {
    const { orgId } = c.req.valid('param');
    const ctx = serviceContext(c);
    const auth = authOf(c);
    const authority = await tenantAuthorityOf(ctx, auth, orgId, 'org:manage');
    assertOrgBoundKey(authority);
    return c.json(await startQuadReset(ctx, requestActor(c), authority, modeOf(auth)), 202);
  },
);

register(
  quadCodesRoutes,
  'quad-codes',
  {
    method: 'get',
    operationId: 'quad-codes.getQuadCodesReset',
    path: '/{orgId}/quad-codes/reset',
    summary: 'The newest QuadCode reset of the mode, with its progress',
    params: OrgIdParamSchema,
    response: QuadResetReadSchema,
    auth: READ,
  },
  async (c) => {
    const { orgId } = c.req.valid('param');
    const ctx = serviceContext(c);
    const auth = authOf(c);
    await tenantAuthorityOf(ctx, auth, orgId, 'org:read');
    return c.json({ reset: await readQuadReset(ctx, orgId, modeOf(auth)) });
  },
);
