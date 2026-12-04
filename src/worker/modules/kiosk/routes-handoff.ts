import type { OpenAPIHono } from '@hono/zod-openapi';
import { z } from 'zod';
import { KioskHandoffRevokeParamsSchema } from '../../../shared/contracts/scan-kiosk.ts';
import { KioskLiveSnapshotSchema } from '../../../shared/contracts/scan-kiosk-api.ts';
import type { AppBindings } from '../../platform/context.ts';
import { register } from '../../platform/openapi.ts';
import { serviceContext } from '../../platform/service-context.ts';
import { requireScanActor } from '../scan/guard.ts';
import { revokeKioskHandoff } from './handoff.ts';
import { kioskLive } from './live.ts';
import { kioskActor } from './routes-device.ts';

/** A kiosk revokes its own handoff, and polls what changed for it. Both answer while it is paused (K2). */
export function registerKioskHandoffRoutes(scanRoutes: OpenAPIHono<AppBindings>): void {
  const device = requireScanActor({
    capability: 'passes:operate',
    staffOptional: true,
    help: true,
    keepIdle: true,
  });
  scanRoutes.use('/kiosk/handoff/:id/revoke', device);
  scanRoutes.use('/kiosk/live', device);

  register(
    scanRoutes,
    'scan',
    {
      method: 'post',
      path: '/kiosk/handoff/{id}/revoke',
      summary: 'Revoke the kiosk’s own handoff link',
      params: KioskHandoffRevokeParamsSchema,
      status: 204,
    },
    async (c) => {
      await revokeKioskHandoff(serviceContext(c), kioskActor(c), c.req.valid('param').id);
      return c.body(null, 204, { 'cache-control': 'no-store' });
    },
  );

  register(
    scanRoutes,
    'scan',
    {
      method: 'get',
      path: '/kiosk/live',
      summary: 'What changed for this kiosk since its cursor',
      query: z.strictObject({ cursor: z.string().max(64).optional() }),
      response: KioskLiveSnapshotSchema,
    },
    async (c) => {
      c.header('Cache-Control', 'no-store');
      return c.json(await kioskLive(serviceContext(c), kioskActor(c), c.req.valid('query').cursor));
    },
  );
}
