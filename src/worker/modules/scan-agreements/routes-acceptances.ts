import { IdParamSchema } from '../../../shared/contracts/common.ts';
import { AgreementAcceptanceListSchema } from '../../../shared/contracts/scan-agreements.ts';
import { type createRouter, register } from '../../platform/openapi.ts';
import { authOf, passScopeOf, svc, tenantAuthorityOf } from '../passes/http.ts';
import { tenantPassForRead } from '../passes/pass-access.ts';
import { listPassAcceptances } from './acceptances.ts';

/** GET /passes/{id}/agreements: mounted on the passes router. */
export function registerAcceptanceRoutes(passesRoutes: ReturnType<typeof createRouter>): void {
  register(
    passesRoutes,
    'passes',
    {
      method: 'get',
      path: '/{id}/agreements',
      summary: 'The agreements a pass has accepted, newest first',
      auth: {
        scope: 'scans:read',
        capability: 'scanning:read',
        feature: { key: 'scanning.kioskWalkIn', testWaived: true },
      },
      params: IdParamSchema,
      response: AgreementAcceptanceListSchema,
    },
    async (c) => {
      const ctx = svc(c);
      const { pass, scope } = await tenantPassForRead(
        ctx,
        authOf(c),
        c.req.valid('param').id,
        passScopeOf(c),
      );
      await tenantAuthorityOf(ctx, authOf(c), pass.orgId, 'scanning:read');
      return c.json(await listPassAcceptances(ctx, pass.id, scope));
    },
  );
}
