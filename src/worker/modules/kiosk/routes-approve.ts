import type { OpenAPIHono } from '@hono/zod-openapi';
import {
  KioskApprovePinSchema,
  KioskApproveSchema,
  KioskViewSchema,
} from '../../../shared/contracts/scan-kiosk.ts';
import type { AppBindings } from '../../platform/context.ts';
import { register } from '../../platform/openapi.ts';
import { serviceContext } from '../../platform/service-context.ts';
import { kioskPrincipal } from '../scan/actor.ts';
import { requireScanActor } from '../scan/guard.ts';
import { pinApproval, redeemApproval } from './approve.ts';
import { kioskActor } from './routes-device.ts';

/** See-desk approval after a staff badge read: the PIN step of a Low read, then the one admit. The device acts, never a signed-in person. */
export function registerKioskApproveRoutes(scanRoutes: OpenAPIHono<AppBindings>): void {
  const device = requireScanActor({
    capability: 'passes:operate',
    staffOptional: true,
    help: true,
    keepIdle: true,
  });
  scanRoutes.use('/kiosk/approve', device);
  scanRoutes.use('/kiosk/approve/pin', device);
  register(
    scanRoutes,
    'scan',
    {
      method: 'post',
      path: '/kiosk/approve/pin',
      summary: 'Lobby: the personal PIN of a badge read that asked for it',
      body: KioskApprovePinSchema,
      response: KioskViewSchema,
    },
    async (c) =>
      c.json(
        await pinApproval(serviceContext(c), kioskPrincipal(kioskActor(c)), c.req.valid('json')),
      ),
  );
  register(
    scanRoutes,
    'scan',
    {
      method: 'post',
      path: '/kiosk/approve',
      summary: 'Lobby: admit the refused guest after a staff badge read',
      body: KioskApproveSchema,
      response: KioskViewSchema,
    },
    async (c) =>
      c.json(
        await redeemApproval(serviceContext(c), kioskPrincipal(kioskActor(c)), c.req.valid('json')),
      ),
  );
}
