import type { OpenAPIHono } from '@hono/zod-openapi';
import {
  KioskCodeSchema,
  KioskConfirmSchema,
  KioskLookupSchema,
  KioskViewSchema,
  KioskWalkInSchema,
} from '../../../shared/contracts/scan-kiosk.ts';
import {
  KioskStaffLookupResultSchema,
  KioskStaffLookupSchema,
} from '../../../shared/contracts/scan-kiosk-api.ts';
import type { AppBindings } from '../../platform/context.ts';
import { register } from '../../platform/openapi.ts';
import { serviceContext } from '../../platform/service-context.ts';
import { kioskPrincipal as principalOf } from '../scan/actor.ts';
import { requireScanActor, type ScanActor, type scanActorOf } from '../scan/guard.ts';
import { kioskCode } from './code-entry.ts';
import { kioskConfirm } from './confirm.ts';
import { kioskLookup } from './lookup.ts';
import { registerKioskApproveRoutes } from './routes-approve.ts';
import { kioskActor, registerKioskDeviceRoutes } from './routes-device.ts';
import { registerKioskHandoffRoutes } from './routes-handoff.ts';
import { registerKioskOfflineRoutes } from './routes-offline.ts';
import { registerKioskProfileAdmitRoutes } from './routes-profile-admit.ts';
import { registerKioskProfileAttemptRoutes } from './routes-profile-attempt.ts';
import { registerKioskProfileCardRoutes } from './routes-profile-card.ts';
import { registerKioskProfileDeskRoutes } from './routes-profile-desk.ts';
import { registerKioskScanRoute } from './routes-scan.ts';
import { registerKioskStaffMenuRoutes } from './routes-staff-menu.ts';
import { kioskStaffLookup } from './staff-lookup.ts';
import { kioskWalkIn } from './walk-in.ts';

/** Find me and its confirm answer as the device, whoever is signed in on it (K-D4): no staff role applies. */
const kioskPrincipal = (c: Parameters<typeof scanActorOf>[0]): ScanActor =>
  principalOf(kioskActor(c));

/** Find me, guest code and their confirm, and the staff menu's "Check someone in" lookup. */
export function registerKioskLookupRoutes(scanRoutes: OpenAPIHono<AppBindings>): void {
  registerKioskDeviceRoutes(scanRoutes);
  registerKioskHandoffRoutes(scanRoutes);
  registerKioskScanRoute(scanRoutes);
  registerKioskApproveRoutes(scanRoutes);
  registerKioskOfflineRoutes(scanRoutes);
  registerKioskStaffMenuRoutes(scanRoutes);
  registerKioskProfileAttemptRoutes(scanRoutes);
  registerKioskProfileDeskRoutes(scanRoutes);
  registerKioskProfileAdmitRoutes(scanRoutes);
  registerKioskProfileCardRoutes(scanRoutes);
  const device = requireScanActor({
    capability: 'passes:operate',
    staffOptional: true,
    help: true,
    // A guest's lookup and confirm are not staff activity: they leave the staff binding's idle timer alone.
    keepIdle: true,
  });
  const staff = requireScanActor({ capability: 'passes:operate', help: true });
  scanRoutes.use('/kiosk/lookup', device);
  scanRoutes.use('/kiosk/code', device);
  scanRoutes.use('/kiosk/confirm', device);
  scanRoutes.use('/kiosk/walk-in', device);
  scanRoutes.use('/kiosk/staff/lookup', staff);

  register(
    scanRoutes,
    'scan',
    {
      method: 'post',
      path: '/kiosk/lookup',
      summary: 'Find me: look a guest up',
      body: KioskLookupSchema,
      response: KioskViewSchema,
    },
    async (c) =>
      c.json(await kioskLookup(serviceContext(c), kioskPrincipal(c), c.req.valid('json'))),
  );

  register(
    scanRoutes,
    'scan',
    {
      method: 'post',
      path: '/kiosk/code',
      summary: 'Guest code: look a guest up by the code on their pass',
      body: KioskCodeSchema,
      response: KioskViewSchema,
    },
    async (c) => c.json(await kioskCode(serviceContext(c), kioskPrincipal(c), c.req.valid('json'))),
  );

  register(
    scanRoutes,
    'scan',
    {
      method: 'post',
      path: '/kiosk/confirm',
      summary: 'Find me: confirm the people chosen',
      body: KioskConfirmSchema,
      response: KioskViewSchema,
    },
    async (c) =>
      c.json(await kioskConfirm(serviceContext(c), kioskPrincipal(c), c.req.valid('json'))),
  );

  register(
    scanRoutes,
    'scan',
    {
      method: 'post',
      path: '/kiosk/staff/lookup',
      summary: 'Staff menu: find someone to check in',
      body: KioskStaffLookupSchema,
      response: KioskStaffLookupResultSchema,
    },
    async (c) =>
      c.json(await kioskStaffLookup(serviceContext(c), kioskActor(c), c.req.valid('json'))),
  );

  register(
    scanRoutes,
    'scan',
    {
      method: 'post',
      path: '/kiosk/walk-in',
      summary: 'Walk-in: issue a pass, store the acceptances, check the guest in',
      body: KioskWalkInSchema,
      response: KioskViewSchema,
      xFeature: { key: 'scanning.kioskWalkIn', testWaived: true },
    },
    async (c) =>
      c.json(await kioskWalkIn(serviceContext(c), kioskPrincipal(c), c.req.valid('json'))),
  );
}
