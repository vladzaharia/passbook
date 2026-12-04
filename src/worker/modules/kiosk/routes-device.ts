import type { OpenAPIHono } from '@hono/zod-openapi';
import {
  KioskConfigSchema,
  KioskHeartbeatResultSchema,
  KioskHeartbeatSchema,
} from '../../../shared/contracts/scan-kiosk.ts';
import { isKioskRole } from '../../../shared/scan-roles.ts';
import type { AppBindings } from '../../platform/context.ts';
import { ForbiddenError } from '../../platform/errors.ts';
import { register } from '../../platform/openapi.ts';
import { serviceContext } from '../../platform/service-context.ts';
import { requireScanActor, type ScanActor, scanActorOf } from '../scan/guard.ts';
import { kioskConfig } from './config.ts';
import { kioskHeartbeat } from './heartbeat.ts';

/** These answer a kiosk only. K2's guard allow-list makes the same refusal before the route runs. */
export function kioskActor(c: Parameters<typeof scanActorOf>[0]): ScanActor {
  const actor = scanActorOf(c);
  if (actor.principal !== 'scanner' || !isKioskRole(actor.scanner?.deviceRole))
    throw new ForbiddenError('This is for a kiosk.', 'KIOSK_ONLY');
  return actor;
}

/** The kiosk's own config and its 30-second heartbeat. Both answer while it is paused (K2). */
export function registerKioskDeviceRoutes(scanRoutes: OpenAPIHono<AppBindings>): void {
  const device = requireScanActor({
    capability: 'passes:operate',
    staffOptional: true,
    help: true,
  });
  scanRoutes.use('/kiosk/config', device);
  scanRoutes.use('/kiosk/heartbeat', device);

  register(
    scanRoutes,
    'scan',
    {
      method: 'get',
      path: '/kiosk/config',
      summary: 'The kiosk’s own settings, under its plan',
      response: KioskConfigSchema,
    },
    async (c) => {
      const config = await kioskConfig(serviceContext(c), kioskActor(c));
      c.header('Cache-Control', 'no-store');
      return c.json(config);
    },
  );

  register(
    scanRoutes,
    'scan',
    {
      method: 'post',
      path: '/kiosk/heartbeat',
      summary: 'The kiosk reports its screen and learns its epoch and pause',
      body: KioskHeartbeatSchema,
      response: KioskHeartbeatResultSchema,
    },
    async (c) =>
      c.json(
        await kioskHeartbeat(
          serviceContext(c),
          kioskActor(c),
          c.req.valid('json'),
          c.req.header('cf-connecting-ip'),
        ),
      ),
  );
}
