import type { OpenAPIHono } from '@hono/zod-openapi';
import {
  KioskDeskAdmitSchema,
  KioskDeskAdmittedSchema,
} from '../../../shared/contracts/scan-kiosk-profile-admit.ts';
import type { AppBindings } from '../../platform/context.ts';
import { register } from '../../platform/openapi.ts';
import { serviceContext } from '../../platform/service-context.ts';
import { requireScanActor } from '../scan/guard.ts';
import { admitKioskDesk } from './profile-admit.ts';
import { kioskActor } from './routes-device.ts';

export function registerKioskProfileAdmitRoutes(routes: OpenAPIHono<AppBindings>) {
  routes.use(
    '/kiosk/staff/profile-desk/admit',
    requireScanActor({ capability: 'passes:operate', help: true }),
  );
  register(
    routes,
    'scan',
    {
      method: 'post',
      path: '/kiosk/staff/profile-desk/admit',
      summary: 'Complete one attended kiosk check-in',
      body: KioskDeskAdmitSchema,
      response: KioskDeskAdmittedSchema,
    },
    async (c) => {
      c.header('cache-control', 'private, no-store');
      return c.json(await admitKioskDesk(serviceContext(c), kioskActor(c), c.req.valid('json')));
    },
  );
}
