import { IdParamSchema } from '../../../shared/contracts/common.ts';
import {
  ZapierEventParamSchema,
  ZapierHookSchema,
  ZapierMeSchema,
  ZapierSampleListSchema,
  ZapierSubscribeSchema,
} from '../../../shared/contracts/webhooks-zapier.ts';
import { createRouter, guard, register } from '../../platform/openapi.ts';
import { serviceContext } from '../../platform/service-context.ts';
import { requireTenantSessionOrApiKey } from '../passes/http.ts';
import { authorizeZapier } from './access.ts';
import * as service from './service.ts';

/**
 * /api/v1/zapier: the REST hooks of the Zapier app. Only a `zapier:hooks` key bound to a live Zapier connection
 * passes (`authorizeZapier`); a session, any other key and an unbound key are refused, and no other route accepts
 * this scope.
 */
export const zapierRoutes = createRouter();
guard(zapierRoutes, requireTenantSessionOrApiKey(['zapier:hooks']));

register(
  zapierRoutes,
  'zapier',
  {
    method: 'get',
    path: '/me',
    summary: 'The organization, mode and connection of this Zapier key',
    response: ZapierMeSchema,
  },
  async (c) => {
    const ctx = serviceContext(c);
    const access = await authorizeZapier(ctx, c.var.auth);
    return c.json({
      orgId: access.authority.orgId,
      orgName: access.orgName,
      connectionId: access.connectionId,
      mode: access.authority.mode,
    });
  },
);

register(
  zapierRoutes,
  'zapier',
  {
    method: 'post',
    path: '/hooks',
    summary: 'Subscribe a Zap: an endpoint this connection owns',
    body: ZapierSubscribeSchema,
    status: 201,
    response: ZapierHookSchema,
  },
  async (c) => {
    const ctx = serviceContext(c);
    const access = await authorizeZapier(ctx, c.var.auth);
    return c.json(await service.subscribe(ctx, access, c.req.valid('json')), 201);
  },
);

register(
  zapierRoutes,
  'zapier',
  {
    method: 'delete',
    path: '/hooks/{id}',
    summary: 'Unsubscribe a Zap (204 for an id this connection does not own)',
    params: IdParamSchema,
    status: 204,
  },
  async (c) => {
    const ctx = serviceContext(c);
    const access = await authorizeZapier(ctx, c.var.auth);
    await service.unsubscribe(ctx, access, c.req.valid('param').id);
    return new Response(null, { status: 204 });
  },
);

register(
  zapierRoutes,
  'zapier',
  {
    method: 'get',
    path: '/samples/{event}',
    summary: 'A sample event, as the Zap trigger reads it (perform-list and sample data)',
    params: ZapierEventParamSchema,
    response: ZapierSampleListSchema,
  },
  async (c) => {
    const ctx = serviceContext(c);
    const access = await authorizeZapier(ctx, c.var.auth);
    return c.json(service.sample(ctx, access, c.req.valid('param').event));
  },
);
