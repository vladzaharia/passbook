import type { OpenAPIHono } from '@hono/zod-openapi';
import {
  IdentifyResultSchema,
  ScanIdentifyRequestSchema,
} from '../../../shared/contracts/scan-identify.ts';
import type { AppBindings } from '../../platform/context.ts';
import { register } from '../../platform/openapi.ts';
import { serviceContext } from '../../platform/service-context.ts';
import { scanActorOf } from './guard.ts';
import { identify } from './identify.ts';

export function registerScanIdentifyRoutes(scanRoutes: OpenAPIHono<AppBindings>): void {
  register(
    scanRoutes,
    'scan',
    {
      method: 'post',
      path: '/identify',
      summary: 'Look up a code',
      body: ScanIdentifyRequestSchema,
      response: IdentifyResultSchema,
    },
    async (c) => {
      const actor = scanActorOf(c);
      return c.json(await identify(serviceContext(c), actor, c.req.valid('json')));
    },
  );
}
