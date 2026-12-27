import { z } from 'zod';
import { IdSchema } from '../../../shared/contracts/common.ts';
import { ProfileSharingPolicySchema } from '../../../shared/contracts/profile-sharing.ts';
import { type createRouter, register } from '../../platform/openapi.ts';
import { serviceContext } from '../../platform/service-context.ts';
import { authOf } from '../passes/http.ts';
import { approveProfilePolicy, profilePolicies } from './profile-policies.ts';

const Query = z.strictObject({ orgId: IdSchema });
const List = z.strictObject({ items: z.array(ProfileSharingPolicySchema) });
export function registerProfilePolicies(router: ReturnType<typeof createRouter>): void {
  register(
    router,
    'templates',
    {
      method: 'get',
      auth: { human: true, requestMode: true },
      path: '/profile-policies',
      summary: 'List approved Test detail sharing policies',
      query: Query,
      response: List,
    },
    async (c) =>
      c.json({
        items: await profilePolicies(serviceContext(c), authOf(c), c.req.valid('query').orgId),
      }),
  );
  register(
    router,
    'templates',
    {
      method: 'post',
      auth: { human: true, requestMode: true },
      path: '/profile-policies',
      summary: 'Approve a Test detail sharing policy',
      query: Query,
      body: ProfileSharingPolicySchema,
      response: ProfileSharingPolicySchema,
      status: 201,
    },
    async (c) =>
      c.json(
        await approveProfilePolicy(
          serviceContext(c),
          authOf(c),
          c.req.valid('query').orgId,
          c.req.valid('json'),
        ),
        201,
      ),
  );
}
