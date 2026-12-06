import type { OpenAPIHono } from '@hono/zod-openapi';
import { PracticeCodesSchema } from '../../../shared/contracts/scan-practice-codes.ts';
import {
  PracticeDeviceResetBodySchema,
  PracticeKitSchema,
} from '../../../shared/contracts/scan-practice-kit.ts';
import type { AppBindings } from '../../platform/context.ts';
import { register } from '../../platform/openapi.ts';
import { enforceRateLimit } from '../../platform/rate-limit.ts';
import { serviceContext } from '../../platform/service-context.ts';
import { requireScanActor, scanActorOf } from './guard.ts';
import { practiceCodes } from './practice-codes.ts';
import { resetDeviceKit, syncDeviceKit } from './practice-device.ts';

/** The scanner's practice kit: the signed-in person's passes at round start and chapter start. */
export function registerScanPracticeKitRoutes(scanRoutes: OpenAPIHono<AppBindings>): void {
  for (const path of ['/practice-kit/sync', '/practice-kit/reset'])
    scanRoutes.use(path, requireScanActor({ capability: 'passes:operate' }));
  // The codes route answers a person who is not signed in as it answers every other refusal: 404.
  scanRoutes.use(
    '/practice-kit/codes',
    requireScanActor({ capability: 'passes:operate', staffOptional: true }),
  );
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
  register(
    scanRoutes,
    'scan',
    {
      method: 'get',
      path: '/practice-kit/codes',
      summary: 'Practice codes of the Test kit',
      response: PracticeCodesSchema,
    },
    async (c) => {
      const actor = scanActorOf(c);
      await enforceRateLimit(c.env, 'RL_SCAN_LOOKUP', `practice-codes:${actor.actorKey}`);
      const body = await practiceCodes(serviceContext(c), actor);
      c.header('Cache-Control', 'no-store');
      return c.json(body);
    },
  );
}
