import {
  GuestVisitReceiptSchema,
  GuestVisitSchema,
  IncludedGuestsQuerySchema,
  IncludedGuestsSchema,
} from '../../../shared/contracts/scan-guest-visit.ts';
import { type createRouter, register } from '../../platform/openapi.ts';
import { serviceContext } from '../../platform/service-context.ts';
import { scanActorOf } from './guard.ts';
import { includedGuests, moveGuest } from './guest-visit.ts';

export function registerGuestVisitRoutes(routes: ReturnType<typeof createRouter>) {
  register(
    routes,
    'scan',
    {
      method: 'get',
      path: '/parties/included',
      summary: 'Read included guest visits for an admitted member',
      query: IncludedGuestsQuerySchema,
      response: IncludedGuestsSchema,
    },
    async (c) => {
      c.header('cache-control', 'private, no-store');
      return c.json(
        await includedGuests(serviceContext(c), scanActorOf(c), c.req.valid('query').passId),
      );
    },
  );
  register(
    routes,
    'scan',
    {
      method: 'post',
      path: '/parties/included/visit',
      summary: 'Confirm one included guest departure or return',
      body: GuestVisitSchema,
      response: GuestVisitReceiptSchema,
    },
    async (c) => {
      c.header('cache-control', 'private, no-store');
      return c.json(await moveGuest(serviceContext(c), scanActorOf(c), c.req.valid('json')));
    },
  );
}
