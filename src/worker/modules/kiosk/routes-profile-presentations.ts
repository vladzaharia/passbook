import type { OpenAPIHono } from '@hono/zod-openapi';
import {
  PresentationIntentRequestSchema,
  PresentationIntentSchema,
  PresentationOperationSchema,
  PresentationReceiptSchema,
  PresentationReferenceSchema,
  PresentationRequestSchema,
} from '../../../shared/contracts/scan-credentials.ts';
import type { AppBindings } from '../../platform/context.ts';
import { register } from '../../platform/openapi.ts';
import { serviceContext } from '../../platform/service-context.ts';
import { requireScanActor } from '../scan/guard.ts';
import {
  cancelPresentation,
  issueIntent,
  presentationStatus,
  reservePresentation,
} from '../scan/presentations.ts';
import { kioskActor } from './routes-device.ts';

const path = '/kiosk/staff/profile-presentations';

export function registerKioskPresentations(routes: OpenAPIHono<AppBindings>) {
  const staff = requireScanActor({ capability: 'passes:operate' });
  for (const suffix of ['', '/intent', '/status', '/cancel']) routes.use(path + suffix, staff);
  register(
    routes,
    'scan',
    {
      method: 'post',
      path: `${path}/intent`,
      summary: 'Authorize a fresh Test Lobby manager presentation',
      body: PresentationIntentRequestSchema,
      response: PresentationIntentSchema,
    },
    async (c) => {
      c.header('cache-control', 'private, no-store');
      return c.json(
        await issueIntent(serviceContext(c), kioskActor(c), c.req.valid('json'), 'kiosk'),
      );
    },
  );
  register(
    routes,
    'scan',
    {
      method: 'post',
      path,
      summary: 'Reserve a single secure Test Lobby presentation',
      body: PresentationRequestSchema,
      response: PresentationReceiptSchema,
    },
    async (c) => {
      c.header('cache-control', 'private, no-store');
      return c.json(
        await reservePresentation(serviceContext(c), kioskActor(c), c.req.valid('json'), 'kiosk'),
      );
    },
  );
  register(
    routes,
    'scan',
    {
      method: 'post',
      path: `${path}/status`,
      summary: 'Recover the Lobby presentation without another card read',
      body: PresentationOperationSchema,
      response: PresentationReceiptSchema,
    },
    async (c) => {
      c.header('cache-control', 'private, no-store');
      return c.json(
        await presentationStatus(
          serviceContext(c),
          kioskActor(c),
          c.req.valid('json').idempotencyKey,
          'kiosk',
        ),
      );
    },
  );
  register(
    routes,
    'scan',
    {
      method: 'post',
      path: `${path}/cancel`,
      summary: 'End an unused Test Lobby presentation',
      body: PresentationReferenceSchema,
      response: PresentationReceiptSchema,
    },
    async (c) => {
      c.header('cache-control', 'private, no-store');
      return c.json(
        await cancelPresentation(
          serviceContext(c),
          kioskActor(c),
          c.req.valid('json').presentation,
          'kiosk',
        ),
      );
    },
  );
}
