import { z } from 'zod';
import { IdSchema } from '../../../shared/contracts/common.ts';
import {
  ProfileAttachmentSchema,
  ProfileAttachmentStateSchema,
} from '../../../shared/contracts/profile-sharing.ts';
import { BadRequestError } from '../../platform/errors.ts';
import { idempotencyKeyHeader } from '../../platform/idempotency.ts';
import { type createRouter, register } from '../../platform/openapi.ts';
import { authOf, passScopeOf, svc } from './http.ts';
import { attachProfilePolicy, profileAttachmentState } from './profile-attachment.ts';

const Params = z.strictObject({ id: IdSchema });
const Response = z.strictObject({ id: IdSchema });
export function registerPassProfilePolicies(router: ReturnType<typeof createRouter>): void {
  register(
    router,
    'passes',
    {
      method: 'get',
      auth: { human: true, requestMode: true, orgSso: false },
      path: '/{id}/profile-policies',
      summary: 'Review Test detail sharing on a pass',
      params: Params,
      response: ProfileAttachmentStateSchema,
    },
    async (c) =>
      c.json(
        await profileAttachmentState(svc(c), authOf(c), c.req.valid('param').id, passScopeOf(c)),
      ),
  );
  register(
    router,
    'passes',
    {
      method: 'post',
      auth: { human: true, requestMode: true, orgSso: false },
      path: '/{id}/profile-policies',
      summary: 'Attach a reviewed Test detail sharing policy',
      params: Params,
      body: ProfileAttachmentSchema,
      response: Response,
      status: 201,
    },
    async (c) => {
      const key = idempotencyKeyHeader(c.req.header('idempotency-key'));
      if (!key)
        throw new BadRequestError('Send an Idempotency-Key header.', 'IDEMPOTENCY_KEY_REQUIRED');
      const id = await attachProfilePolicy(
        svc(c),
        authOf(c),
        c.req.valid('param').id,
        passScopeOf(c),
        c.req.valid('json'),
        key,
      );
      return c.json({ id }, 201);
    },
  );
}
