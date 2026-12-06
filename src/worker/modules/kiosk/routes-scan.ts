import type { OpenAPIHono } from '@hono/zod-openapi';
import { KioskViewSchema } from '../../../shared/contracts/scan-kiosk.ts';
import { KioskScanSchema } from '../../../shared/contracts/scan-kiosk-api.ts';
import type { AppBindings } from '../../platform/context.ts';
import { register } from '../../platform/openapi.ts';
import { markGuardDone } from '../../platform/request-timing.ts';
import { serviceContext } from '../../platform/service-context.ts';
import { kioskPrincipal } from '../scan/actor.ts';
import { requireScanActor } from '../scan/guard.ts';
import { kioskActor } from './routes-device.ts';
import { kioskScan } from './scan.ts';

/** `POST /scan`: a kiosk's guest scans their own pass. Runs as the device, never as a signed-in person. */
export function registerKioskScanRoute(scanRoutes: OpenAPIHono<AppBindings>): void {
  scanRoutes.use(
    '/',
    requireScanActor({ capability: 'passes:operate', staffOptional: true, help: true }),
  );
  // Before the body is read: a person or a staff device is refused as such, never as a bad body.
  scanRoutes.post('/', async (c, next) => {
    kioskActor(c);
    await next();
  });
  register(
    scanRoutes,
    'scan',
    {
      method: 'post',
      path: '/',
      summary: 'Lobby: scan a pass',
      body: KioskScanSchema,
      response: KioskViewSchema,
    },
    async (c) => {
      const actor = kioskPrincipal(kioskActor(c));
      markGuardDone(c, actor.orgId);
      return c.json(await kioskScan(serviceContext(c), actor, c.req.valid('json')));
    },
  );
}
