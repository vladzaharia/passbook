import {
  AdmissionPartySchema,
  PartyResultSchema,
  PartyReviewSchema,
} from '../../../shared/contracts/scan-parties.ts';
import { type createRouter, register } from '../../platform/openapi.ts';
import { serviceContext } from '../../platform/service-context.ts';
import { scanActorOf } from './guard.ts';
import { admitParty, reviewParty } from './party-admission.ts';
import { registerGuestVisitRoutes } from './routes-guest-visit.ts';

export function registerPartyRoutes(routes: ReturnType<typeof createRouter>) {
  registerGuestVisitRoutes(routes);
  register(
    routes,
    'scan',
    {
      method: 'post',
      path: '/parties/review',
      summary: 'Review an approved party',
      body: AdmissionPartySchema.shape.input,
      response: PartyReviewSchema,
    },
    async (c) => {
      c.header('cache-control', 'private, no-store');
      return c.json(await reviewParty(serviceContext(c), scanActorOf(c), c.req.valid('json')));
    },
  );
  register(
    routes,
    'scan',
    {
      method: 'post',
      path: '/parties',
      summary: 'Admit an approved party',
      body: AdmissionPartySchema,
      response: PartyResultSchema,
    },
    async (c) => {
      c.header('cache-control', 'private, no-store');
      return c.json(await admitParty(serviceContext(c), scanActorOf(c), c.req.valid('json')));
    },
  );
}
