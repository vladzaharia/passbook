import type { OpenAPIHono } from '@hono/zod-openapi';
import { z } from 'zod';
import {
  CustomerDisplayPreviewRequestSchema,
  CustomerDisplayPreviewSchema,
} from '../../../shared/contracts/scan-customer-preview.ts';
import type { AppBindings } from '../../platform/context.ts';
import { register } from '../../platform/openapi.ts';
import { serviceContext } from '../../platform/service-context.ts';
import { previewDeviceCustomerDisplay } from './customer-preview.ts';
import { requireScanActor, scanActorOf } from './guard.ts';

const IdParam = z.object({ id: z.string().min(1).max(64) });

/** `POST /scan/devices/{id}/customer-display/preview`: console admins only; reads, never writes. */
export function registerScanCustomerPreviewRoute(router: OpenAPIHono<AppBindings>): void {
  router.use(
    '/devices/:id/customer-display/preview',
    requireScanActor({ capability: 'scanning:manage' }),
  );
  register(
    router,
    'scan',
    {
      method: 'post',
      path: '/devices/{id}/customer-display/preview',
      summary: 'Preview customer display settings',
      params: IdParam,
      body: CustomerDisplayPreviewRequestSchema,
      response: CustomerDisplayPreviewSchema,
      codes: ['SCANNER_NOT_FOUND', 'CUSTOMER_PREVIEW_INVALID'],
    },
    async (c) =>
      c.json(
        await previewDeviceCustomerDisplay(
          serviceContext(c),
          scanActorOf(c),
          c.req.valid('param').id,
          c.req.valid('json'),
        ),
      ),
  );
}
