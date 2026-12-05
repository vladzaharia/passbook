import {
  IdParamSchema,
  RevokeCredentialsResultSchema,
  RevokeCredentialsSchema,
} from '../../../shared/contracts/index.ts';
import { createRouter, register } from '../../platform/openapi.ts';
import { serviceContext } from '../../platform/service-context.ts';
import { STEP_UP_SECONDS } from '../../platform/sign-in-guard.ts';
import { requestActor } from '../audit/http.ts';
import { adminOf } from './routes-platform.ts';
import { revokeCredentialsSince } from './service-credentials.ts';

export const orgsCredentialsRoutes = createRouter();

// A person's, with a fresh sign-in: a key made in the compromise must not be able to clean up after it.
register(
  orgsCredentialsRoutes,
  'orgs',
  {
    auth: { platform: 'platform:orgs', stepUp: { maxAgeSec: STEP_UP_SECONDS } },
    method: 'post',
    path: '/{id}/credentials/revoke',
    summary: 'Revoke the access a suspended organization gained since a time',
    params: IdParamSchema,
    body: RevokeCredentialsSchema,
    response: RevokeCredentialsResultSchema,
  },
  async (c) =>
    c.json(
      await revokeCredentialsSince(
        serviceContext(c),
        requestActor(c),
        c.req.valid('param').id,
        c.req.valid('json').since,
        adminOf(c),
      ),
    ),
);
