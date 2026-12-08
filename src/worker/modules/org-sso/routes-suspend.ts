import {
  IdParamSchema,
  OrgSsoConfigSchema,
  SuspendOrgSsoSchema,
} from '../../../shared/contracts/index.ts';
import { createRouter, register } from '../../platform/openapi.ts';
import { serviceContext } from '../../platform/service-context.ts';
import { STEP_UP_SECONDS } from '../../platform/sign-in-guard.ts';
import { requestActor } from '../audit/http.ts';
import { suspendOrgSso } from './suspend.ts';

/** Mount at /api/v1/platform. A person's call, never a key's. */
export const platformOrgSsoRoutes = createRouter();

register(
  platformOrgSsoRoutes,
  'orgs',
  {
    method: 'post',
    path: '/orgs/{id}/sso/suspend',
    summary:
      "Suspend an organization's sign-on with a reason. Ends its sessions and mails its admins.",
    operationId: 'platform.suspendOrgSso',
    params: IdParamSchema,
    body: SuspendOrgSsoSchema,
    response: OrgSsoConfigSchema,
    auth: { platform: 'platform:orgs', stepUp: { maxAgeSec: STEP_UP_SECONDS } },
  },
  async (c) =>
    c.json(
      await suspendOrgSso(
        serviceContext(c),
        requestActor(c),
        c.req.valid('param').id,
        c.req.valid('json').reason,
      ),
    ),
);
