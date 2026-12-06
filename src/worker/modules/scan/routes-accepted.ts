import type { OpenAPIHono } from '@hono/zod-openapi';
import type { Context } from 'hono';
import { z } from 'zod';
import { AcceptedPassesSchema } from '../../../shared/contracts/scan-accepted.ts';
import type { AppBindings } from '../../platform/context.ts';
import { reportDenied } from '../../platform/denied.ts';
import { ForbiddenError } from '../../platform/errors.ts';
import { register } from '../../platform/openapi.ts';
import { serviceContext } from '../../platform/service-context.ts';
import { acceptedPassesFor, isStaffDevice, openAcceptedAsset } from './accepted-passes.ts';
import type { ScanActor } from './actor.ts';
import { scanActorOf } from './guard.ts';

/** A paired scan device only; the refusal is audited like the guard's own. */
function staffDeviceOf(c: Context<AppBindings>): ScanActor {
  const actor = scanActorOf(c);
  if (isStaffDevice(actor)) return actor;
  const auth = c.var.auth;
  if (auth) reportDenied(c, 'FORBIDDEN', auth);
  throw new ForbiddenError('Only a paired scanner can read this.', 'STAFF_DEVICE_REQUIRED');
}

/** An image never changes for its URL: the URL carries the template and branding version. */
const IMAGE_CACHE = 'private, max-age=86400, immutable';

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
    async (c) => c.json(await acceptedPassesFor(serviceContext(c), staffDeviceOf(c))),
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
      const image = await openAcceptedAsset(serviceContext(c), staffDeviceOf(c), templateId, name);
      return new Response(image.body, {
        headers: { 'content-type': image.contentType, 'cache-control': IMAGE_CACHE },
      });
    },
  );
}
