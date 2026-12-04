import {
  IdentityCertificateListSchema,
  IdentityRunSchema,
  IdentitySchema,
  IdParamSchema,
  RetireIdentitySchema,
} from '../../../shared/contracts/index.ts';
import { ForbiddenError, NotFoundError } from '../../platform/errors.ts';
import { idempotentJson, principalOf } from '../../platform/idempotency.ts';
import { type createRouter, register } from '../../platform/openapi.ts';
import { serviceContext } from '../../platform/service-context.ts';
import { STEP_UP_SECONDS } from '../../platform/sign-in-guard.ts';
import { requestActor } from '../audit/http.ts';
import { authOf, tenantAuthorityOf } from '../passes/http.ts';
import { requireOrgAccessOr404 } from './access.ts';
import { listIdentityCertificates } from './cert-admin.ts';
import { getIdentityRow } from './repo.ts';
import { requireRetirable, retireIdentity } from './retire.ts';
import { renewIdentity } from './runs-service.ts';

/** Managed identity actions on /api/v1/identities. Platform admins and keys, except the certificate list, which a member reads for their org. */
export function registerManagedRoutes(identitiesRoutes: ReturnType<typeof createRouter>): void {
  register(
    identitiesRoutes,
    'identities',
    {
      method: 'post',
      auth: { platform: 'platform:identities', stepUp: { maxAgeSec: STEP_UP_SECONDS } },
      path: '/{id}/renew',
      summary: 'Get a new certificate now (managed identities)',
      params: IdParamSchema,
      status: 202,
      response: IdentityRunSchema,
    },
    async (c) =>
      c.json(await renewIdentity(serviceContext(c), requestActor(c), c.req.valid('param').id), 202),
  );
  register(
    identitiesRoutes,
    'identities',
    {
      method: 'post',
      path: '/{id}/retire',
      auth: {
        scope: 'identities:write',
        capability: 'org:manage',
        stepUp: { maxAgeSec: STEP_UP_SECONDS },
      },
      summary: 'Retire an identity of the organization for good (Idempotency-Key)',
      params: IdParamSchema,
      body: RetireIdentitySchema,
      response: IdentitySchema,
    },
    async (c) => {
      const ctx = serviceContext(c);
      const { id } = c.req.valid('param');
      const body = c.req.valid('json');
      const row = await requireRetirable(ctx, id);
      const auth = authOf(c);
      // A scope route: a member of that org, or a key of it. Anyone else sees no such identity.
      try {
        await tenantAuthorityOf(ctx, auth, row.org_id as string, 'org:manage');
      } catch (error) {
        if (error instanceof ForbiddenError)
          throw new NotFoundError('Not found.', 'IDENTITY_NOT_FOUND');
        throw error;
      }
      return idempotentJson(
        c,
        ctx,
        {
          orgId: row.org_id as string,
          mode: auth.mode,
          principal: principalOf(auth),
          body: { id, ...body },
        },
        200,
        () => retireIdentity(ctx, requestActor(c), row, body.confirm),
      );
    },
  );
  register(
    identitiesRoutes,
    'identities',
    {
      method: 'get',
      path: '/{id}/certificates',
      summary: 'Certificate history of an identity, newest first',
      params: IdParamSchema,
      response: IdentityCertificateListSchema,
    },
    async (c) => {
      const ctx = serviceContext(c);
      const { id } = c.req.valid('param');
      const row = await getIdentityRow(ctx.env.DB, id);
      if (!row) throw new NotFoundError('Signing identity not found.', 'IDENTITY_NOT_FOUND');
      await requireOrgAccessOr404(ctx, c, row.org_id, 'integrations:read', 'IDENTITY_NOT_FOUND');
      return c.json(await listIdentityCertificates(ctx, id));
    },
  );
}
