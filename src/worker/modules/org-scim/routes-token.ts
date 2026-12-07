import {
  IdParamSchema,
  OrgScimRevokedSchema,
  OrgScimTokenSchema,
} from '../../../shared/contracts/index.ts';
import { ForbiddenError } from '../../platform/errors.ts';
import { createRouter, register } from '../../platform/openapi.ts';
import { serviceContext } from '../../platform/service-context.ts';
import { STEP_UP_SECONDS } from '../../platform/sign-in-guard.ts';
import { requestActor } from '../audit/http.ts';
import { isPersonalOrg } from '../orgs/repo-personal.ts';
import { authOf, tenantAuthorityOf } from '../passes/http.ts';
import { mintOrgScimToken, revokeOrgScimToken } from './token-service.ts';

/** Mount at /api/v1/orgs ahead of `orgsRoutes`. Live mode only; a person who signed in recently. */
export const orgScimTokenRoutes = createRouter();

const AUTH = {
  scope: 'org:write',
  capability: 'org:manage',
  stepUp: { maxAgeSec: STEP_UP_SECONDS },
} as const;

async function liveOrgAdmin(c: Parameters<typeof authOf>[0], orgId: string) {
  const auth = authOf(c);
  if (auth.kind !== 'session')
    throw new ForbiddenError(
      'Only a signed-in person can manage the team sync token.',
      'SCIM_TOKEN_HUMAN_ONLY',
    );
  const authority = await tenantAuthorityOf(serviceContext(c), auth, orgId, 'org:manage');
  if (await isPersonalOrg(serviceContext(c).env.DB, orgId))
    throw new ForbiddenError(
      'Team sync is not available for a personal organization.',
      'SCIM_PERSONAL_ORG',
    );
  if (authority.mode !== 'live') throw new ForbiddenError('Team sync works in Live mode only.');
}

register(
  orgScimTokenRoutes,
  'orgs',
  {
    method: 'post',
    path: '/{id}/scim-token',
    summary:
      "Make the organization's team sync token, shown once. It replaces the previous one. Needs the Team sync feature.",
    operationId: 'orgs.postOrgScimToken',
    params: IdParamSchema,
    status: 201,
    response: OrgScimTokenSchema,
    auth: AUTH,
  },
  async (c) => {
    const { id } = c.req.valid('param');
    await liveOrgAdmin(c, id);
    const made = await mintOrgScimToken(
      serviceContext(c),
      requestActor(c),
      id,
      new URL(c.req.url).origin,
    );
    c.header('cache-control', 'no-store');
    return c.json(made, 201);
  },
);

register(
  orgScimTokenRoutes,
  'orgs',
  {
    method: 'delete',
    path: '/{id}/scim-token',
    summary: "Revoke the organization's team sync token. The directory's next call is refused.",
    operationId: 'orgs.deleteOrgScimToken',
    params: IdParamSchema,
    response: OrgScimRevokedSchema,
    auth: AUTH,
  },
  async (c) => {
    const { id } = c.req.valid('param');
    await liveOrgAdmin(c, id);
    return c.json({ revoked: await revokeOrgScimToken(serviceContext(c), requestActor(c), id) });
  },
);
