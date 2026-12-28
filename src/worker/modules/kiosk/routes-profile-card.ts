import type { OpenAPIHono } from '@hono/zod-openapi';
import {
  CardOnlyDisplaySchema,
  CardOnlyInputSchema,
  CardOnlyNoticeSchema,
  CardOnlyOutcomeResultSchema,
  CardOnlyOutcomeSchema,
  CardOnlyResultSchema,
  CardOnlySaveSchema,
  CardOnlyViewSchema,
} from '../../../shared/contracts/scan-card-only.ts';
import type { AppBindings } from '../../platform/context.ts';
import { register } from '../../platform/openapi.ts';
import { serviceContext } from '../../platform/service-context.ts';
import { requireScanActor } from '../scan/guard.ts';
import {
  outcomeKioskCard,
  previewKioskCard,
  saveKioskCard,
  viewKioskCard,
} from './profile-desk-card.ts';
import { kioskActor } from './routes-device.ts';

export function registerKioskProfileCardRoutes(routes: OpenAPIHono<AppBindings>) {
  for (const path of ['preview', 'save', 'view', 'outcome'])
    routes.use(
      `/kiosk/staff/profile-desk/card-only/${path}`,
      requireScanActor({ capability: 'passes:operate', help: true }),
    );
  register(
    routes,
    'scan',
    {
      method: 'post',
      path: '/kiosk/staff/profile-desk/card-only/preview',
      summary: 'Preview a private card review',
      body: CardOnlyInputSchema,
      response: CardOnlyNoticeSchema,
    },
    async (c) => {
      c.header('cache-control', 'private, no-store');
      return c.json(await previewKioskCard(serviceContext(c), kioskActor(c), c.req.valid('json')));
    },
  );
  register(
    routes,
    'scan',
    {
      method: 'post',
      path: '/kiosk/staff/profile-desk/card-only/save',
      summary: 'Save a private card review',
      body: CardOnlySaveSchema,
      response: CardOnlyResultSchema,
    },
    async (c) => {
      c.header('cache-control', 'private, no-store');
      return c.json(await saveKioskCard(serviceContext(c), kioskActor(c), c.req.valid('json')));
    },
  );
  register(
    routes,
    'scan',
    {
      method: 'post',
      path: '/kiosk/staff/profile-desk/card-only/view',
      summary: 'View a private card review',
      body: CardOnlyViewSchema,
      response: CardOnlyDisplaySchema,
    },
    async (c) => {
      c.header('cache-control', 'private, no-store');
      return c.json(await viewKioskCard(serviceContext(c), kioskActor(c), c.req.valid('json')));
    },
  );
  register(
    routes,
    'scan',
    {
      method: 'post',
      path: '/kiosk/staff/profile-desk/card-only/outcome',
      summary: 'Record a private card review outcome',
      body: CardOnlyOutcomeSchema,
      response: CardOnlyOutcomeResultSchema,
    },
    async (c) => {
      c.header('cache-control', 'private, no-store');
      return c.json(await outcomeKioskCard(serviceContext(c), kioskActor(c), c.req.valid('json')));
    },
  );
}
