import { OrgRoleCatalogSchema, OrgRolesParamsSchema } from '../../../shared/contracts/org-roles.ts';
import { ForbiddenError } from '../../platform/errors.ts';
import { createRouter, register } from '../../platform/openapi.ts';
import { assertKeyMayReadOrg, keyOrgNotFound } from '../../platform/repo-own-personal.ts';
import { serviceContext } from '../../platform/service-context.ts';
import { authOf, tenantAuthorityOf } from '../passes/http.ts';
import { readOrgRoleCatalog } from './service-roles.ts';

/** Mount at /api/v1/orgs. Any member (or `org:read` key) reads the catalogue a role picker needs. */
export const orgRolesRoutes = createRouter();
orgRolesRoutes.use('/:id/roles', async (c, next) => {
  await next();
  c.header('cache-control', 'no-store');
});

register(
  orgRolesRoutes,
  'orgs',
  {
    method: 'get',
    path: '/{id}/roles',
    summary: 'List the organization roles: levels and add-ons, with what the plan allows',
    params: OrgRolesParamsSchema,
    response: OrgRoleCatalogSchema,
    auth: { scope: 'org:read', capability: 'org:read' },
  },
  async (c) => {
    const { id } = c.req.valid('param');
    const ctx = serviceContext(c);
    await assertKeyMayReadOrg(ctx, authOf(c), id, keyOrgNotFound);
    const authority = await tenantAuthorityOf(ctx, authOf(c), id, 'org:read');
    if (authority.orgId !== id) throw new ForbiddenError();
    return c.json(await readOrgRoleCatalog(ctx, id));
  },
);
