import type { OpenAPIHono } from '@hono/zod-openapi';
import { z } from 'zod';
import {
  KioskBatchRequestSchema,
  KioskBatchResultSchema,
  KioskRosterSchema,
} from '../../../shared/contracts/scan-kiosk-api.ts';
import type { AppBindings } from '../../platform/context.ts';
import { register } from '../../platform/openapi.ts';
import { serviceContext } from '../../platform/service-context.ts';
import { kioskPrincipal } from '../scan/actor.ts';
import { requireScanActor } from '../scan/guard.ts';
import { kioskBatch, kioskRoster } from './offline.ts';
import { kioskActor } from './routes-device.ts';

/** A kiosk's offline list and its queued check-ins. Both refuse while it is paused (K2's allow-list). */
export function registerKioskOfflineRoutes(scanRoutes: OpenAPIHono<AppBindings>): void {
  const device = requireScanActor({ capability: 'passes:operate', staffOptional: true });
  scanRoutes.use('/kiosk/roster', device);
  scanRoutes.use('/kiosk/batch', device);

  register(
    scanRoutes,
    'scan',
    {
      method: 'get',
      path: '/kiosk/roster',
      summary: 'Lobby: the offline check-in list',
      query: z.object({
        cursor: z.string().max(128).optional(),
        since: z.coerce.number().int().nonnegative().optional(),
      }),
      response: KioskRosterSchema,
    },
    async (c) => {
      const res = await kioskRoster(
        serviceContext(c),
        kioskPrincipal(kioskActor(c)),
        c.req.valid('query'),
      );
      c.header('Cache-Control', 'no-store');
      return c.json(res);
    },
  );

  register(
    scanRoutes,
    'scan',
    {
      method: 'post',
      path: '/kiosk/batch',
      summary: 'Lobby: upload check-ins queued offline',
      body: KioskBatchRequestSchema,
      response: KioskBatchResultSchema,
    },
    async (c) => {
      return c.json(
        await kioskBatch(serviceContext(c), kioskPrincipal(kioskActor(c)), c.req.valid('json')),
      );
    },
  );
}
