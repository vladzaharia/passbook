import {
  IdParamSchema,
  OrgSsoCheckSchema,
  OrgSsoConfigSchema,
  PutOrgSsoSchema,
} from '../../../shared/contracts/index.ts';
import { orgSsoScope } from '../../platform/auth-org-scope.ts';
import { ForbiddenError } from '../../platform/errors.ts';
import { createRouter, register } from '../../platform/openapi.ts';
import { serviceContext } from '../../platform/service-context.ts';
import { STEP_UP_SECONDS } from '../../platform/sign-in-guard.ts';
import { requestActor } from '../audit/http.ts';
import { isPersonalOrg } from '../orgs/repo-personal.ts';
import { authOf, tenantAuthorityOf } from '../passes/http.ts';
import { checkOrgSso, getOrgSso, putOrgSso } from './service.ts';

/** Mount at /api/v1/orgs ahead of `orgsRoutes`. Polaris ID sessions and `org:sso` keys; never an org sign-on session. */
export const orgSsoRoutes = createRouter();

const READ = { scope: 'org:sso', capability: 'org:manage', orgSso: 'scoped' } as const;
const WRITE = { ...READ, stepUp: { maxAgeSec: STEP_UP_SECONDS } } as const;

export async function ssoAdmin(c: Parameters<typeof authOf>[0], orgId: string, write: boolean) {
  const auth = authOf(c);
  if (auth.kind === 'session' && auth.scopeOrg) throw orgSsoScope();
  const ctx = serviceContext(c);
  const authority = await tenantAuthorityOf(ctx, auth, orgId, 'org:manage');
  if (write) {
    if (await isPersonalOrg(ctx.env.DB, orgId))
      throw new ForbiddenError(
        'Org sign-on is not available for a personal organization.',
        'ORG_SSO_PERSONAL_ORG',
      );
    if (authority.mode !== 'live')
      throw new ForbiddenError('Org sign-on works in Live mode only.', 'ORG_SSO_LIVE_ONLY');
  }
}

register(
  orgSsoRoutes,
  'orgs',
  {
    method: 'get',
    path: '/{id}/sso',
    summary:
      "Read the organization's sign-on config and the DNS records its domains need. The secret is never returned.",
    operationId: 'orgs.getOrgSso',
    params: IdParamSchema,
    response: OrgSsoConfigSchema,
    auth: READ,
  },
  async (c) => {
    const { id } = c.req.valid('param');
    await ssoAdmin(c, id, false);
    c.header('cache-control', 'no-store');
    return c.json(await getOrgSso(serviceContext(c), id));
  },
);

register(
  orgSsoRoutes,
  'orgs',
  {
    method: 'put',
    path: '/{id}/sso',
    summary:
      "Set the organization's sign-on issuer, client, secret and domains. A change returns it to draft, ends its sign-on sessions and mails the org admins. The secret is write-only.",
    operationId: 'orgs.putOrgSso',
    params: IdParamSchema,
    body: PutOrgSsoSchema,
    response: OrgSsoConfigSchema,
    auth: WRITE,
  },
  async (c) => {
    const { id } = c.req.valid('param');
    await ssoAdmin(c, id, true);
    c.header('cache-control', 'no-store');
    return c.json(await putOrgSso(serviceContext(c), requestActor(c), id, c.req.valid('json')));
  },
);

register(
  orgSsoRoutes,
  'orgs',
  {
    method: 'post',
    path: '/{id}/sso/check',
    summary: "Look up the organization's domain records now.",
    operationId: 'orgs.checkOrgSso',
    params: IdParamSchema,
    response: OrgSsoCheckSchema,
    auth: WRITE,
  },
  async (c) => {
    const { id } = c.req.valid('param');
    await ssoAdmin(c, id, true);
    return c.json(await checkOrgSso(serviceContext(c), id));
  },
);
