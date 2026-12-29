import { IdParamSchema, OkSchema } from '../../../shared/contracts/index.ts';
import {
  BeneficiaryInvitationSchema,
  BeneficiaryInviteSchema,
  BeneficiarySchema,
  ClaimBeneficiarySchema,
  EnrollTestProfileSchema,
} from '../../../shared/contracts/pass-beneficiaries.ts';
import { limitBody } from '../../platform/body-limit.ts';
import { createRouter, register } from '../../platform/openapi.ts';
import { serviceContext } from '../../platform/service-context.ts';
import { PROFILE_WRITE, profileSession } from '../people/profile-session.ts';
import type { PrepareRelationship } from '../people/relationship-types.ts';
import {
  enrollTestProfile,
  inviteBeneficiary,
  linkBeneficiary,
} from '../people/service-relationships.ts';

import { registerCarrierClaims } from './routes-carriers.ts';
import { registerProfileDelegations } from './routes-profile-delegations.ts';

export function profilePassRoutes(prepare: PrepareRelationship) {
  const routes = createRouter();
  routes.use('*', limitBody(4096));
  register(
    routes,
    'me',
    {
      method: 'post',
      path: '/{id}/test-enrollment',
      auth: PROFILE_WRITE,
      summary: 'Enable a Test profile for this organization',
      params: IdParamSchema,
      body: EnrollTestProfileSchema,
      response: OkSchema,
    },
    async (c) => {
      c.header('cache-control', 'private, no-store');
      return c.json(
        await enrollTestProfile(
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
      path: '/{id}/invitations',
      auth: PROFILE_WRITE,
      summary: 'Invite a beneficiary to a seat',
      params: IdParamSchema,
      body: BeneficiaryInviteSchema,
      response: BeneficiaryInvitationSchema,
    },
    async (c) => {
      c.header('cache-control', 'private, no-store');
      return c.json(
        await inviteBeneficiary(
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
      path: '/{id}/beneficiaries',
      auth: PROFILE_WRITE,
      summary: 'Claim a beneficiary slot',
      params: IdParamSchema,
      body: ClaimBeneficiarySchema,
      response: BeneficiarySchema,
    },
    async (c) => {
      c.header('cache-control', 'private, no-store');
      return c.json(
        await linkBeneficiary(
          serviceContext(c),
          profileSession(c),
          c.req.valid('param').id,
          c.req.valid('json'),
          prepare,
        ),
      );
    },
  );
  registerProfileDelegations(routes);
  registerCarrierClaims(routes);
  return routes;
}
