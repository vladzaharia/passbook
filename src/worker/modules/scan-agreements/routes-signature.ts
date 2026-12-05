import { IdParamSchema, IdSchema } from '../../../shared/contracts/common.ts';
import { NotFoundError } from '../../platform/errors.ts';
import { type createRouter, register } from '../../platform/openapi.ts';
import { actorFor, authOf, passScopeOf, svc, tenantAuthorityOf } from '../passes/http.ts';
import { tenantPassForRead } from '../passes/pass-access.ts';
import { readSignature } from './signature-read.ts';

/** GET /passes/{id}/agreements/{aid}/signature: mounted on the passes router. */
export function registerSignatureRoutes(passesRoutes: ReturnType<typeof createRouter>): void {
  register(
    passesRoutes,
    'passes',
    {
      method: 'get',
      path: '/{id}/agreements/{aid}/signature',
      summary: 'The signature image of one accepted agreement',
      auth: {
        scope: 'scanning:admin',
        capability: 'scanning:manage',
        feature: { key: 'scanning.kioskWalkIn', testWaived: true },
      },
      params: IdParamSchema.extend({ aid: IdSchema }),
      binary: 'image/png',
    },
    async (c) => {
      const ctx = svc(c);
      const { id, aid } = c.req.valid('param');
      const { pass, scope } = await tenantPassForRead(ctx, authOf(c), id, passScopeOf(c));
      if (pass.mode !== scope.mode) throw new NotFoundError('Pass not found.', 'PASS_NOT_FOUND');
      await tenantAuthorityOf(ctx, authOf(c), pass.orgId, 'scanning:manage');
      const png = await readSignature(ctx, actorFor(c), pass, aid);
      return c.body(png as Uint8Array<ArrayBuffer>, 200, {
        'content-type': 'image/png',
        'cache-control': 'no-store',
        'x-content-type-options': 'nosniff',
      });
    },
  );
}
