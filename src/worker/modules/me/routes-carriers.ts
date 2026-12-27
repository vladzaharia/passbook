import {
  AssignedCarrierSchema,
  BeneficiaryCardPassesSchema,
  ClaimCarrierSchema,
  HolderActionSchema,
  HolderCardsSchema,
} from '../../../shared/contracts/carriers.ts';
import { IdParamSchema, OkSchema } from '../../../shared/contracts/index.ts';
import {
  SeatPreviewInputSchema,
  SeatPreviewSchema,
} from '../../../shared/contracts/pass-beneficiaries.ts';
import { type createRouter, register } from '../../platform/openapi.ts';
import { serviceContext } from '../../platform/service-context.ts';
import { cards, claim, controlCard, guestCardPasses } from '../carriers/service.ts';
import { PROFILE_READ, PROFILE_WRITE, profileSession } from '../people/profile-session.ts';
import { previewSeat } from '../people/service-relationships.ts';

export function registerCarrierClaims(routes: ReturnType<typeof createRouter>) {
  register(
    routes,
    'me',
    {
      method: 'get',
      path: '/beneficiary-cards',
      auth: PROFILE_READ,
      response: BeneficiaryCardPassesSchema,
      summary: 'List Test passes where you are the invited beneficiary',
    },
    async (c) => {
      c.header('cache-control', 'private, no-store');
      return c.json(await guestCardPasses(serviceContext(c), profileSession(c)));
    },
  );
  register(
    routes,
    'me',
    {
      method: 'post',
      path: '/seat-preview',
      auth: PROFILE_WRITE,
      body: SeatPreviewInputSchema,
      response: SeatPreviewSchema,
      summary: 'Check a Test beneficiary invitation',
    },
    async (c) => {
      c.header('cache-control', 'private, no-store');
      return c.json(await previewSeat(serviceContext(c), profileSession(c), c.req.valid('json')));
    },
  );
  register(
    routes,
    'me',
    {
      method: 'get',
      path: '/{id}/cards',
      auth: PROFILE_READ,
      params: IdParamSchema,
      response: HolderCardsSchema,
      summary: 'List your registered Test cards for a pass',
    },
    async (c) => {
      c.header('cache-control', 'private, no-store');
      return c.json(await cards(serviceContext(c), profileSession(c), c.req.valid('param').id));
    },
  );
  register(
    routes,
    'me',
    {
      method: 'post',
      path: '/{id}/cards',
      auth: PROFILE_WRITE,
      params: IdParamSchema,
      body: HolderActionSchema,
      response: OkSchema,
      summary: 'Manage a registered Test card',
    },
    async (c) => {
      c.header('cache-control', 'private, no-store');
      return c.json(
        await controlCard(
          serviceContext(c),
          profileSession(c),
          c.req.valid('param').id,
          c.req.valid('json'),
        ),
      );
    },
  );
  register(
    routes,
    'me',
    {
      method: 'post',
      path: '/{id}/carriers',
      auth: PROFILE_WRITE,
      params: IdParamSchema,
      summary: 'Claim a card for a verified beneficiary',
      body: ClaimCarrierSchema,
      response: AssignedCarrierSchema,
    },
    async (c) => {
      c.header('cache-control', 'private, no-store');
      return c.json(
        await claim(
          serviceContext(c),
          profileSession(c),
          c.req.valid('param').id,
          c.req.valid('json'),
        ),
      );
    },
  );
}
