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
import { type createRouter, register } from '../../platform/openapi.ts';
import { serviceContext } from '../../platform/service-context.ts';
import { previewCardOnly, saveCardOnly, viewCardOnly } from '../people/card-only.ts';
import { recordCardOutcome } from '../people/card-outcome.ts';
import { scanActorOf } from './guard.ts';

export function registerCardRoutes(routes: ReturnType<typeof createRouter>) {
  register(
    routes,
    'scan',
    {
      method: 'post',
      path: '/profile-desk/card-only/preview',
      summary: 'Preview card-only details',
      body: CardOnlyInputSchema,
      response: CardOnlyNoticeSchema,
    },
    async (c) => {
      c.header('cache-control', 'private, no-store');
      return c.json(await previewCardOnly(serviceContext(c), scanActorOf(c), c.req.valid('json')));
    },
  );
  register(
    routes,
    'scan',
    {
      method: 'post',
      path: '/profile-desk/card-only/save',
      summary: 'Save card-only details',
      body: CardOnlySaveSchema,
      response: CardOnlyResultSchema,
    },
    async (c) => {
      c.header('cache-control', 'private, no-store');
      return c.json(await saveCardOnly(serviceContext(c), scanActorOf(c), c.req.valid('json')));
    },
  );
  register(
    routes,
    'scan',
    {
      method: 'post',
      path: '/profile-desk/card-only/view',
      summary: 'View card-only details',
      body: CardOnlyViewSchema,
      response: CardOnlyDisplaySchema,
    },
    async (c) => {
      c.header('cache-control', 'private, no-store');
      return c.json(await viewCardOnly(serviceContext(c), scanActorOf(c), c.req.valid('json')));
    },
  );
  register(
    routes,
    'scan',
    {
      method: 'post',
      path: '/profile-desk/card-only/outcome',
      summary: 'Outcome card-only details',
      body: CardOnlyOutcomeSchema,
      response: CardOnlyOutcomeResultSchema,
    },
    async (c) => {
      c.header('cache-control', 'private, no-store');
      return c.json(
        await recordCardOutcome(serviceContext(c), scanActorOf(c), c.req.valid('json')),
      );
    },
  );
}
