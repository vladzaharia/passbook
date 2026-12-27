import { z } from 'zod';
import { IdParamSchema, IdSchema, OkSchema } from '../../../shared/contracts/index.ts';
import {
  DelegateRequestSchema,
  DelegationInvitationSchema,
  DelegationSchema,
  RedeemDelegationSchema,
  RevokeDelegationSchema,
} from '../../../shared/contracts/person-delegations.ts';
import { type createRouter, register } from '../../platform/openapi.ts';
import { serviceContext } from '../../platform/service-context.ts';
import { delegateRequest, redeemDelegation, revokeDelegation } from '../people/delegation.ts';
import { PROFILE_WRITE, profileSession } from '../people/profile-session.ts';

export function registerProfileDelegations(routes: ReturnType<typeof createRouter>) {
  register(
    routes,
    'me',
    {
      method: 'post',
      path: '/{id}/delegations',
      auth: PROFILE_WRITE,
      params: IdParamSchema,
      summary: 'Delegate one sharing action',
      body: DelegateRequestSchema,
      response: DelegationInvitationSchema,
    },
    async (c) => {
      c.header('cache-control', 'private, no-store');
      return c.json(
        await delegateRequest(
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
      path: '/{id}/delegations/accept',
      auth: PROFILE_WRITE,
      params: IdParamSchema,
      summary: 'Accept a delegation',
      body: RedeemDelegationSchema,
      response: DelegationSchema,
    },
    async (c) => {
      c.header('cache-control', 'private, no-store');
      return c.json(
        await redeemDelegation(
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
      path: '/{id}/delegations/{delegationId}/revoke',
      auth: PROFILE_WRITE,
      params: z.object({ id: IdSchema, delegationId: IdSchema }),
      summary: 'Revoke a delegation',
      body: RevokeDelegationSchema,
      response: OkSchema,
    },
    async (c) => {
      c.header('cache-control', 'private, no-store');
      const { id, delegationId } = c.req.valid('param');
      return c.json(
        await revokeDelegation(
          serviceContext(c),
          profileSession(c),
          id,
          delegationId,
          c.req.valid('json'),
        ),
      );
    },
  );
}
