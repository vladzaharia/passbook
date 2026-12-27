import { IdParamSchema } from '../../../shared/contracts/common.ts';
import {
  ProfileDecisionInputSchema,
  ProfileDecisionNoticeSchema,
  ProfileDecisionReceiptSchema,
} from '../../../shared/contracts/profile-decision.ts';
import { limitBody } from '../../platform/body-limit.ts';
import { idempotencyKeyHeader } from '../../platform/idempotency.ts';
import { type createRouter, register } from '../../platform/openapi.ts';
import { serviceContext } from '../../platform/service-context.ts';
import { decideProfileRequest, profileDecisionNotice } from '../people/decision.ts';
import { PROFILE_READ, PROFILE_WRITE, profileSession } from '../people/profile-session.ts';

export function registerProfileDecisions(routes: ReturnType<typeof createRouter>) {
  routes.use('/sharing/*', limitBody(4096));
  register(
    routes,
    'me',
    {
      method: 'get',
      path: '/sharing/{id}',
      auth: PROFILE_READ,
      summary: 'Review a sharing request',
      params: IdParamSchema,
      response: ProfileDecisionNoticeSchema,
    },
    async (c) => {
      c.header('Cache-Control', 'private, no-store');
      return c.json(
        await profileDecisionNotice(serviceContext(c), profileSession(c), c.req.valid('param').id),
      );
    },
  );
  register(
    routes,
    'me',
    {
      method: 'post',
      path: '/sharing/{id}',
      auth: PROFILE_WRITE,
      summary: 'Decide a sharing request',
      params: IdParamSchema,
      body: ProfileDecisionInputSchema,
      response: ProfileDecisionReceiptSchema,
    },
    async (c) => {
      c.header('Cache-Control', 'private, no-store');
      return c.json(
        await decideProfileRequest(
          serviceContext(c),
          profileSession(c),
          c.req.valid('param').id,
          c.req.valid('json'),
          idempotencyKeyHeader(c.req.header('idempotency-key')),
        ),
      );
    },
  );
}
