import type { OpenAPIHono } from '@hono/zod-openapi';
import { z } from 'zod';
import { ScanReachPinSchema } from '../../../shared/contracts/scan-help.ts';
import { ScanDeviceSignOutSchema } from '../../../shared/contracts/scan-session.ts';
import type { AppBindings } from '../../platform/context.ts';
import { register } from '../../platform/openapi.ts';
import { serviceContext } from '../../platform/service-context.ts';
import { signOutDevice } from './device-sign-out.ts';
import { requireScanActor, scanActorOf } from './guard.ts';

const IdParam = z.object({ id: z.string().min(1).max(64) });

/** Reach actions on other devices of the session. */
export function registerScanDeviceRoutes(scanRoutes: OpenAPIHono<AppBindings>): void {
  scanRoutes.use('/devices/*', requireScanActor({ capability: 'passes:operate' }));
  register(
    scanRoutes,
    'scan',
    {
      method: 'post',
      path: '/devices/{id}/sign-out',
      summary: 'Sign out the person on another device of this session',
      params: IdParam,
      body: ScanReachPinSchema,
      response: ScanDeviceSignOutSchema,
    },
    async (c) =>
      c.json(await signOutDevice(serviceContext(c), scanActorOf(c), c.req.valid('param').id)),
  );
}
