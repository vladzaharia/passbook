import {
  AddOrgSsoExemptionSchema,
  IdParamSchema,
  OrgSsoConfigSchema,
  OrgSsoEnforceResultSchema,
  OrgSsoExemptionListSchema,
  OrgSsoExemptionParamSchema,
} from '../../../shared/contracts/index.ts';
import { orgSsoScope } from '../../platform/auth-org-scope.ts';
import { ForbiddenError } from '../../platform/errors.ts';
import { createRouter, register } from '../../platform/openapi.ts';
import { serviceContext } from '../../platform/service-context.ts';
import { STEP_UP_SECONDS } from '../../platform/sign-in-guard.ts';
import { requestActor } from '../audit/http.ts';
import { isPersonalOrg } from '../orgs/repo-personal.ts';
import { authOf, tenantAuthorityOf } from '../passes/http.ts';
import './fence-use.ts';
import { disableOrgSso, enableOrgSso, enforceOrgSso, unenforceOrgSso } from './enforce.ts';
import { addOrgSsoExemption, listOrgSsoExemptions, removeOrgSsoExemption } from './exemptions.ts';

/**
 * Mount at /api/v1/orgs beside `orgSsoRoutes`. Polaris ID sessions with a fresh step-up, platform admins and `org:sso`
 * keys; an org sign-on session never reaches these (the handler refuses it before any authority is built).
 */
export const orgSsoLifecycleRoutes = createRouter();

const READ = { scope: 'org:sso', capability: 'org:manage', orgSso: 'scoped' } as const;
const WRITE = { ...READ, stepUp: { maxAgeSec: STEP_UP_SECONDS } } as const;

async function lifecycleAdmin(c: Parameters<typeof authOf>[0], orgId: string, write: boolean) {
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
  c.header('cache-control', 'no-store');
  return authority;
}

register(
  orgSsoLifecycleRoutes,
  'orgs',
  {
    method: 'post',
    path: '/{id}/sso/enable',
    summary: 'Turn org sign-on on after a passing test. Polaris ID and email sign-in keep working.',
    operationId: 'orgs.enableOrgSso',
    params: IdParamSchema,
    response: OrgSsoConfigSchema,
    auth: WRITE,
  },
  async (c) => {
    const { id } = c.req.valid('param');
    await lifecycleAdmin(c, id, true);
    return c.json(await enableOrgSso(serviceContext(c), requestActor(c), id));
  },
);

register(
  orgSsoLifecycleRoutes,
  'orgs',
  {
    method: 'post',
    path: '/{id}/sso/enforce',
    summary:
      "Make org sign-on the only way in. Needs a test newer than the last change. Ends members' personal and member keys, Workbench member tokens and CLI tokens, except exempt admins'; org integration keys stay. Returns the counts.",
    operationId: 'orgs.enforceOrgSso',
    params: IdParamSchema,
    response: OrgSsoEnforceResultSchema,
    auth: WRITE,
  },
  async (c) => {
    const { id } = c.req.valid('param');
    const authority = await lifecycleAdmin(c, id, true);
    return c.json(await enforceOrgSso(serviceContext(c), requestActor(c), authority, id));
  },
);

register(
  orgSsoLifecycleRoutes,
  'orgs',
  {
    method: 'post',
    path: '/{id}/sso/unenforce',
    summary: 'Let Polaris ID and email sign-in work again. Ends the org sign-on sessions.',
    operationId: 'orgs.unenforceOrgSso',
    params: IdParamSchema,
    response: OrgSsoEnforceResultSchema,
    auth: WRITE,
  },
  async (c) => {
    const { id } = c.req.valid('param');
    await lifecycleAdmin(c, id, true);
    return c.json(await unenforceOrgSso(serviceContext(c), requestActor(c), id));
  },
);

register(
  orgSsoLifecycleRoutes,
  'orgs',
  {
    method: 'post',
    path: '/{id}/sso/disable',
    summary: 'Turn org sign-on off. Ends its sessions; the config stays, tested.',
    operationId: 'orgs.disableOrgSso',
    params: IdParamSchema,
    response: OrgSsoEnforceResultSchema,
    auth: WRITE,
  },
  async (c) => {
    const { id } = c.req.valid('param');
    await lifecycleAdmin(c, id, true);
    return c.json(await disableOrgSso(serviceContext(c), requestActor(c), id));
  },
);

register(
  orgSsoLifecycleRoutes,
  'orgs',
  {
    method: 'get',
    path: '/{id}/sso/exemptions',
    summary:
      'List the org admins who can still sign in through Polaris ID when org sign-on is enforced.',
    operationId: 'orgs.listOrgSsoExemptions',
    params: IdParamSchema,
    response: OrgSsoExemptionListSchema,
    auth: READ,
  },
  async (c) => {
    const { id } = c.req.valid('param');
    await lifecycleAdmin(c, id, false);
    return c.json(await listOrgSsoExemptions(serviceContext(c), id));
  },
);

register(
  orgSsoLifecycleRoutes,
  'orgs',
  {
    method: 'post',
    path: '/{id}/sso/exemptions',
    summary:
      'Exempt an org admin from enforced org sign-on. At most two; each use is audited and mailed.',
    operationId: 'orgs.addOrgSsoExemption',
    params: IdParamSchema,
    body: AddOrgSsoExemptionSchema,
    response: OrgSsoExemptionListSchema,
    auth: WRITE,
  },
  async (c) => {
    const { id } = c.req.valid('param');
    await lifecycleAdmin(c, id, true);
    return c.json(
      await addOrgSsoExemption(serviceContext(c), requestActor(c), id, c.req.valid('json').userId),
    );
  },
);

register(
  orgSsoLifecycleRoutes,
  'orgs',
  {
    method: 'delete',
    path: '/{id}/sso/exemptions/{userId}',
    summary: "Remove an org admin's exemption.",
    operationId: 'orgs.removeOrgSsoExemption',
    params: OrgSsoExemptionParamSchema,
    response: OrgSsoExemptionListSchema,
    auth: WRITE,
  },
  async (c) => {
    const { id, userId } = c.req.valid('param');
    await lifecycleAdmin(c, id, true);
    return c.json(await removeOrgSsoExemption(serviceContext(c), requestActor(c), id, userId));
  },
);
