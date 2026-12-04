import {
  ApplyOpsQuerySchema,
  ApplyOpsResponseSchema,
  ApplyOpsSchema,
  IdParamSchema,
} from '../../../shared/contracts/index.ts';
import { type createRouter, register } from '../../platform/openapi.ts';
import { serviceContext } from '../../platform/service-context.ts';
import { applyTemplateOps } from './ops-service.ts';

type Router = ReturnType<typeof createRouter>;

/** POST /{id}/ops: designer ops applied on the server; `dryRun` only validates and builds. */
export function registerTemplateOps(router: Router): void {
  register(
    router,
    'templates',
    {
      method: 'post',
      path: '/{id}/ops',
      summary: 'Apply designer ops to the newest version; dryRun only validates and builds',
      auth: { scope: 'templates:write', capability: 'templates:author' },
      params: IdParamSchema,
      query: ApplyOpsQuerySchema,
      body: ApplyOpsSchema,
      response: ApplyOpsResponseSchema,
    },
    async (c) =>
      c.json(
        await applyTemplateOps(
          serviceContext(c),
          c.var.auth,
          c.req.valid('param').id,
          c.req.valid('json'),
          c.req.valid('query').dryRun === true,
        ),
      ),
  );
}
