import { AssignedCarrierSchema, ClaimCarrierSchema } from '../../../shared/contracts/carriers.ts';
import { IdParamSchema } from '../../../shared/contracts/index.ts';
import { type createRouter, register } from '../../platform/openapi.ts';
import { serviceContext } from '../../platform/service-context.ts';
import { claim } from '../carriers/service.ts';
import { PROFILE_WRITE, profileSession } from '../people/profile-session.ts';

export function registerCarrierClaims(routes: ReturnType<typeof createRouter>) {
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
