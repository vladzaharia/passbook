import type { OpenAPIHono } from '@hono/zod-openapi';
import { z } from 'zod';
import { ScanWorkspaceOrKioskSchema } from '../../../shared/contracts/scan-kiosk-views.ts';
import { SessionDevicesSchema } from '../../../shared/contracts/scanning-session-devices.ts';
import {
  ReportScanDeviceSchema,
  SessionActivitySchema,
} from '../../../shared/contracts/scanning-sessions.ts';
import type { AppBindings } from '../../platform/context.ts';
import { register } from '../../platform/openapi.ts';
import { serviceContext } from '../../platform/service-context.ts';
import { reportDeviceView } from '../kiosk/staff-session-view.ts';
import { scanActorOf } from './guard.ts';
import { sessionActivityFor } from './session-activity.ts';
import { sessionDevicesFor } from './session-devices.ts';

/** Session activity, its devices and this device's capability report. */
export function registerScanSessionInfoRoutes(scanRoutes: OpenAPIHono<AppBindings>): void {
  register(
    scanRoutes,
    'scan',
    {
      method: 'get',
      path: '/activity',
      summary: 'Recent activity on this scanning session',
      query: z.object({ problems: z.enum(['1']).optional() }),
      response: SessionActivitySchema,
    },
    async (c) => {
      const { problems } = c.req.valid('query');
      return c.json(await sessionActivityFor(serviceContext(c), scanActorOf(c), problems === '1'));
    },
  );

  register(
    scanRoutes,
    'scan',
    {
      method: 'get',
      path: '/devices',
      summary: "This session's scanners and who is connected",
      response: SessionDevicesSchema,
    },
    async (c) => c.json(await sessionDevicesFor(serviceContext(c), scanActorOf(c))),
  );

  register(
    scanRoutes,
    'scan',
    {
      method: 'post',
      path: '/device',
      summary: 'Report screen and input capabilities',
      body: ReportScanDeviceSchema,
      response: ScanWorkspaceOrKioskSchema,
    },
    async (c) => {
      const { capabilities, applied } = c.req.valid('json');
      return c.json(
        await reportDeviceView(serviceContext(c), scanActorOf(c), capabilities, applied),
      );
    },
  );
}
