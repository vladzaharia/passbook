import type { OpenAPIHono } from '@hono/zod-openapi';
import {
  KioskDeskChallengeSchema,
  KioskDeskOpenSchema,
} from '../../../shared/contracts/scan-kiosk-profile-desk.ts';
import {
  DeskCancelledSchema,
  DeskCancelSchema,
  DeskCaseSchema,
  DeskChallengeCancelledSchema,
  DeskChallengeCancelSchema,
  DeskChallengeResultSchema,
  DeskResolveResultSchema,
  DeskResolveSchema,
} from '../../../shared/contracts/scan-profile-desk.ts';
import type { AppBindings } from '../../platform/context.ts';
import { register } from '../../platform/openapi.ts';
import { serviceContext } from '../../platform/service-context.ts';
import { requireScanActor } from '../scan/guard.ts';
import { cancelKioskDeskCase, cancelKioskDeskChallenge } from './profile-desk-cancel.ts';
import { createKioskDeskChallenge } from './profile-desk-challenge.ts';
import { resolveKioskDeskCase } from './profile-desk-decision.ts';
import { openKioskDeskCase } from './profile-desk-open.ts';
import { kioskActor } from './routes-device.ts';

export function registerKioskProfileDeskRoutes(routes: OpenAPIHono<AppBindings>) {
  routes.use(
    '/kiosk/staff/profile-desk/resolve',
    requireScanActor({ capability: 'passes:operate', help: true }),
  );
  routes.use(
    '/kiosk/staff/profile-desk/challenge/cancel',
    requireScanActor({ capability: 'passes:operate', help: true }),
  );
  routes.use(
    '/kiosk/staff/profile-desk/cancel',
    requireScanActor({ capability: 'passes:operate', help: true }),
  );
  routes.use(
    '/kiosk/staff/profile-desk/open',
    requireScanActor({ capability: 'passes:operate', help: true }),
  );
  routes.use(
    '/kiosk/staff/profile-desk/challenge',
    requireScanActor({ capability: 'passes:operate', help: true }),
  );
  register(
    routes,
    'scan',
    {
      method: 'post',
      path: '/kiosk/staff/profile-desk/challenge',
      summary: 'Start a private kiosk desk handoff',
      body: KioskDeskChallengeSchema,
      response: DeskChallengeResultSchema,
    },
    async (c) => {
      c.header('cache-control', 'private, no-store');
      return c.json(
        await createKioskDeskChallenge(serviceContext(c), kioskActor(c), c.req.valid('json')),
      );
    },
  );
  register(
    routes,
    'scan',
    {
      method: 'post',
      path: '/kiosk/staff/profile-desk/open',
      summary: 'Open a private kiosk desk case',
      body: KioskDeskOpenSchema,
      response: DeskCaseSchema,
    },
    async (c) => {
      c.header('cache-control', 'private, no-store');
      return c.json(await openKioskDeskCase(serviceContext(c), kioskActor(c), c.req.valid('json')));
    },
  );
  register(
    routes,
    'scan',
    {
      method: 'post',
      path: '/kiosk/staff/profile-desk/resolve',
      summary: 'Resolve a private kiosk desk case',
      body: DeskResolveSchema,
      response: DeskResolveResultSchema,
    },
    async (c) => {
      c.header('cache-control', 'private, no-store');
      return c.json(
        await resolveKioskDeskCase(serviceContext(c), kioskActor(c), c.req.valid('json')),
      );
    },
  );
  register(
    routes,
    'scan',
    {
      method: 'post',
      path: '/kiosk/staff/profile-desk/challenge/cancel',
      summary: 'Cancel a private kiosk handoff',
      body: DeskChallengeCancelSchema,
      response: DeskChallengeCancelledSchema,
    },
    async (c) => {
      c.header('cache-control', 'private, no-store');
      return c.json(
        await cancelKioskDeskChallenge(serviceContext(c), kioskActor(c), c.req.valid('json')),
      );
    },
  );
  register(
    routes,
    'scan',
    {
      method: 'post',
      path: '/kiosk/staff/profile-desk/cancel',
      summary: 'Cancel a private kiosk desk case',
      body: DeskCancelSchema,
      response: DeskCancelledSchema,
    },
    async (c) => {
      c.header('cache-control', 'private, no-store');
      return c.json(
        await cancelKioskDeskCase(serviceContext(c), kioskActor(c), c.req.valid('json')),
      );
    },
  );
}
