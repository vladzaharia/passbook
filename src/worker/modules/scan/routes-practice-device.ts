import type { OpenAPIHono } from '@hono/zod-openapi';
import {
  PracticeDeviceResetBodySchema,
  PracticeKitSchema,
} from '../../../shared/contracts/scan-practice-kit.ts';
import type { AppBindings } from '../../platform/context.ts';
import { register } from '../../platform/openapi.ts';
import { serviceContext } from '../../platform/service-context.ts';
import { requireScanActor, scanActorOf } from './guard.ts';
import { resetDeviceKit, syncDeviceKit } from './practice-device.ts';

/** The scanner's practice kit: the signed-in person's passes at round start and chapter start. */
export function registerScanPracticeKitRoutes(scanRoutes: OpenAPIHono<AppBindings>): void {
  scanRoutes.use('/practice-kit/*', requireScanActor({ capability: 'passes:operate' }));
  register(
    scanRoutes,
    'scan',
    {
      method: 'post',
      path: '/practice-kit/sync',
      summary: 'Practice kit for the signed-in person',
      response: PracticeKitSchema,
    },
    async (c) => c.json(await syncDeviceKit(serviceContext(c), scanActorOf(c))),
  );
  register(
    scanRoutes,
    'scan',
    {
      method: 'post',
      path: '/practice-kit/reset',
      summary: 'Start a practice chapter afresh',
      body: PracticeDeviceResetBodySchema,
      response: PracticeKitSchema,
    },
    async (c) =>
      c.json(await resetDeviceKit(serviceContext(c), scanActorOf(c), c.req.valid('json').chapter)),
  );
}
