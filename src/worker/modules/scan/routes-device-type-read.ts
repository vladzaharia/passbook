import type { OpenAPIHono } from '@hono/zod-openapi';
import { ScanDeviceTypeSchema } from '../../../shared/contracts/scan-device-type.ts';
import type { AppBindings } from '../../platform/context.ts';
import { register } from '../../platform/openapi.ts';
import { serviceContext } from '../../platform/service-context.ts';
import { readDeviceType } from './device-type-read.ts';
import { scanActorOf } from './guard.ts';

export function registerDeviceTypeRead(scanRoutes: OpenAPIHono<AppBindings>): void {
  register(
    scanRoutes,
    'scan',
    {
      method: 'get',
      path: '/device/type',
      summary: 'The type this device is stored as',
      response: ScanDeviceTypeSchema,
    },
    async (c) => c.json(await readDeviceType(serviceContext(c), scanActorOf(c))),
  );
}
