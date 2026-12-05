import type { OpenAPIHono } from '@hono/zod-openapi';
import { z } from 'zod';
import { AcceptedPassesSchema } from '../../../shared/contracts/scan-accepted.ts';
import type { AppBindings } from '../../platform/context.ts';
import { register } from '../../platform/openapi.ts';
import { serviceContext } from '../../platform/service-context.ts';
import { acceptedPassesFor, openAcceptedAsset } from './accepted-passes.ts';
import { scanActorOf } from './guard.ts';

/** The Accepted passes feed: the session's templates drawn from their sample data. */
export function registerScanAcceptedRoutes(scanRoutes: OpenAPIHono<AppBindings>): void {
  register(
    scanRoutes,
    'scan',
    {
      method: 'get',
      path: '/accepted-passes',
      summary: 'Passes this session accepts, drawn from sample data',
      response: AcceptedPassesSchema,
    },
    async (c) => c.json(await acceptedPassesFor(serviceContext(c), scanActorOf(c))),
  );

  register(
    scanRoutes,
    'scan',
    {
      method: 'get',
      path: '/accepted-passes/{templateId}/assets/{name}',
      summary: 'Image of an accepted pass sample',
      params: z.object({ templateId: z.string(), name: z.string() }),
    },
    async (c) => {
      const { templateId, name } = c.req.valid('param');
      return openAcceptedAsset(serviceContext(c), scanActorOf(c), templateId, name);
    },
  );
}
