import type { OpenAPIHono } from '@hono/zod-openapi';
import {
  ScanPushStateSchema,
  ScanPushSubscribeSchema,
} from '../../../shared/contracts/scan-push.ts';
import type { AppBindings } from '../../platform/context.ts';
import { register } from '../../platform/openapi.ts';
import { serviceContext } from '../../platform/service-context.ts';
import { requireScanActor, scanActorOf } from './guard.ts';
import { pushState, subscribePush, unsubscribePush } from './push.ts';

/** Web Push for the signed-in person on this device. */
export function registerScanPushRoutes(scanRoutes: OpenAPIHono<AppBindings>): void {
  const guard = requireScanActor({ capability: 'passes:operate', keepIdle: true });
  scanRoutes.use('/push', guard);
  const spec = { response: ScanPushStateSchema };
  register(
    scanRoutes,
    'scan',
    { method: 'get', path: '/push', summary: 'Read this device’s push state', ...spec },
    async (c) => c.json(await pushState(serviceContext(c), scanActorOf(c))),
  );
  register(
    scanRoutes,
    'scan',
    {
      method: 'put',
      path: '/push',
      summary: 'Save this device’s push subscription',
      body: ScanPushSubscribeSchema,
      ...spec,
    },
    async (c) =>
      c.json(await subscribePush(serviceContext(c), scanActorOf(c), c.req.valid('json'))),
  );
  register(
    scanRoutes,
    'scan',
    { method: 'delete', path: '/push', summary: 'Remove this device’s push subscription', ...spec },
    async (c) => c.json(await unsubscribePush(serviceContext(c), scanActorOf(c))),
  );
}
