import { IdParamSchema, OrgSsoTestSchema } from '../../../shared/contracts/index.ts';
import { NotFoundError } from '../../platform/errors.ts';
import { sha256Hex } from '../../platform/ids.ts';
import { baseUrl } from '../../platform/env.ts';
import { createRouter, register } from '../../platform/openapi.ts';
import { serviceContext } from '../../platform/service-context.ts';
import { STEP_UP_SECONDS } from '../../platform/sign-in-guard.ts';
import { newFlowSecrets } from '../auth/oidc-client.ts';
import { authOf } from '../passes/http.ts';
import { FLOW_TTL_MS } from './flows.ts';
import { getConfig } from './repo.ts';
import { BINDING_PENDING, insertFlow, orgSlug } from './repo-flows.ts';
import { ssoAdmin } from './routes.ts';

/** Mount at /api/v1/orgs. Polaris ID sessions and `org:sso` keys; never an org sign-on session. */
export const orgSsoTestRoutes = createRouter();

register(
  orgSsoTestRoutes,
  'orgs',
  {
    method: 'post',
    path: '/{id}/sso/test',
    summary:
      'Start a test sign-in through the identity provider. Open the returned link in a browser; a pass records the test and signs no one in.',
    operationId: 'orgs.testOrgSso',
    params: IdParamSchema,
    response: OrgSsoTestSchema,
    auth: {
      scope: 'org:sso',
      capability: 'org:manage',
      orgSso: 'scoped',
      stepUp: { maxAgeSec: STEP_UP_SECONDS },
    },
  },
  async (c) => {
    const { id } = c.req.valid('param');
    await ssoAdmin(c, id, true);
    const ctx = serviceContext(c);
    const config = await getConfig(ctx.env.DB, id);
    const slug = await orgSlug(ctx.env.DB, id);
    if (!config || !slug)
      throw new NotFoundError('Org sign-on is not set up.', 'ORG_SSO_NOT_CONFIGURED');
    const auth = authOf(c);
    const secrets = await newFlowSecrets(false);
    await insertFlow(ctx.env.DB, {
      stateHash: await sha256Hex(secrets.state),
      orgId: id,
      configVersion: config.version,
      issuer: config.issuer,
      clientId: config.client_id,
      nonce: secrets.nonce,
      verifier: secrets.verifier,
      redirectPath: null,
      bindingHash: BINDING_PENDING,
      purpose: 'test',
      userId: auth.kind === 'session' ? auth.userId : null,
      expiresAt: ctx.clock.now() + FLOW_TTL_MS,
    });
    c.header('cache-control', 'no-store');
    return c.json({
      url: `${baseUrl(c.env)}/auth/org-sso/${encodeURIComponent(slug)}/start?ticket=${secrets.state}`,
    });
  },
);
