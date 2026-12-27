import type { OpenAPIHono } from '@hono/zod-openapi';
import {
  KioskProfileAttemptActionResultSchema,
  KioskProfileAttemptActionSchema,
} from '../../../shared/contracts/scan-kiosk-profile-attempt.ts';
import type { AppBindings } from '../../platform/context.ts';
import { register } from '../../platform/openapi.ts';
import { serviceContext } from '../../platform/service-context.ts';
import { requireScanActor } from '../scan/guard.ts';
import { kioskProfileAttemptAction } from './profile-attempt.ts';
import { kioskActor } from './routes-device.ts';

export function registerKioskProfileAttemptRoutes(routes: OpenAPIHono<AppBindings>) {
  routes.use(
    '/kiosk/staff/profile-attempt/action',
    requireScanActor({ capability: 'passes:operate', help: true }),
  );
  register(
    routes,
    'scan',
    {
      method: 'post',
      path: '/kiosk/staff/profile-attempt/action',
      summary: 'Resolve the action for one private kiosk review',
      body: KioskProfileAttemptActionSchema,
      response: KioskProfileAttemptActionResultSchema,
    },
    async (c) => {
      c.header('cache-control', 'private, no-store');
      return c.json(
        await kioskProfileAttemptAction(
          serviceContext(c),
          kioskActor(c),
          c.req.valid('json').attemptId,
        ),
      );
    },
  );
}
