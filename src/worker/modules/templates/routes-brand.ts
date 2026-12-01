import { IdParamSchema } from '../../../shared/contracts/index.ts';
import {
  SetTemplateBrandResponseSchema,
  SetTemplateBrandSchema,
  TemplateBrandPreviewQuerySchema,
  TemplateBrandPreviewSchema,
} from '../../../shared/contracts/template-brand.ts';
import { type createRouter, register } from '../../platform/openapi.ts';
import { serviceContext } from '../../platform/service-context.ts';
import { brandPreview, setBrand } from './brand.ts';

type Router = ReturnType<typeof createRouter>;

export function registerTemplateBrand(router: Router): void {
  register(
    router,
    'templates',
    {
      method: 'put',
      path: '/{id}/brand',
      summary: 'Set the draft brand of a template; Live passes keep theirs until a Live release',
      auth: { scope: 'templates:write', capability: 'templates:author' },
      params: IdParamSchema,
      body: SetTemplateBrandSchema,
      response: SetTemplateBrandResponseSchema,
    },
    async (c) =>
      c.json(
        await setBrand(
          serviceContext(c),
          c.var.auth,
          c.req.valid('param').id,
          c.req.valid('json').brandId,
        ),
      ),
  );
  register(
    router,
    'templates',
    {
      method: 'get',
      path: '/{id}/brand/preview',
      summary: 'Count the Live passes that stay on their brand if the draft brand changes',
      auth: { scope: 'templates:read' },
      params: IdParamSchema,
      query: TemplateBrandPreviewQuerySchema,
      response: TemplateBrandPreviewSchema,
    },
    async (c) =>
      c.json(
        await brandPreview(
          serviceContext(c),
          c.var.auth,
          c.req.valid('param').id,
          c.req.valid('query').brandId,
        ),
      ),
  );
}
