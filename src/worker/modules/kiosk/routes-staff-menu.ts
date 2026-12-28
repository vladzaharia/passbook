import type { OpenAPIHono } from '@hono/zod-openapi';
import {
  KioskPausedSchema,
  KioskStaffAdmitSchema,
  KioskStaffExitSchema,
  KioskUnpairedSchema,
  KioskViewSchema,
} from '../../../shared/contracts/scan-kiosk.ts';
import type { AppBindings } from '../../platform/context.ts';
import { register } from '../../platform/openapi.ts';
import { serviceContext } from '../../platform/service-context.ts';
import { requireScanActor } from '../scan/guard.ts';
import { kioskActor } from './routes-device.ts';
import { registerKioskPresentations } from './routes-profile-presentations.ts';
import { kioskStaffAdmit, kioskStaffPause } from './staff-menu.ts';
import { kioskUnpair } from './unpair.ts';

/** The kiosk staff menu's actions under the PIN session: admit anyway, pause, resume and Unpair. */
export function registerKioskStaffMenuRoutes(scanRoutes: OpenAPIHono<AppBindings>): void {
  const staff = requireScanActor({ capability: 'passes:operate', help: true });
  for (const path of ['admit', 'pause', 'resume', 'exit'])
    scanRoutes.use(`/kiosk/staff/${path}`, staff);
  registerKioskPresentations(scanRoutes);
  register(
    scanRoutes,
    'scan',
    {
      method: 'post',
      path: '/kiosk/staff/admit',
      summary: 'Admit anyway, or check someone in, as the signed-in staff member',
      body: KioskStaffAdmitSchema,
      response: KioskViewSchema,
    },
    async (c) =>
      c.json(await kioskStaffAdmit(serviceContext(c), kioskActor(c), c.req.valid('json'))),
  );

  for (const paused of [true, false])
    register(
      scanRoutes,
      'scan',
      {
        method: 'post',
        path: paused ? '/kiosk/staff/pause' : '/kiosk/staff/resume',
        summary: paused ? 'Pause this Lobby from its staff menu' : 'Resume this Lobby',
        response: KioskPausedSchema,
      },
      async (c) => c.json(await kioskStaffPause(serviceContext(c), kioskActor(c), paused)),
    );

  register(
    scanRoutes,
    'scan',
    {
      method: 'post',
      path: '/kiosk/staff/exit',
      summary: 'Unpair this Lobby with a fresh PIN',
      body: KioskStaffExitSchema,
      response: KioskUnpairedSchema,
    },
    async (c) =>
      c.json(await kioskUnpair(serviceContext(c), kioskActor(c), c.req.valid('json').pin)),
  );
}
