import {
  AccessRequestDetailSchema,
  AccessRequestListSchema,
  DeclineAccessRequestSchema,
  ListAccessRequestsQuerySchema,
} from '../../../shared/contracts/access-requests.ts';
import { IdParamSchema } from '../../../shared/contracts/common.ts';
import { platformActorOf } from '../../platform/actor.ts';
import { createRouter, register } from '../../platform/openapi.ts';
import { serviceContext } from '../../platform/service-context.ts';
import { STEP_UP_SECONDS } from '../../platform/sign-in-guard.ts';
import {
  declineRequest,
  deleteRequest,
  getRequest,
  listRequests,
  reopenRequest,
} from './service.ts';

const TAG = 'platform access requests';
/** A platform admin signed in with Polaris ID; a Platform key may read. */
const READ = { platform: 'platform:users', key: true, signIn: 'oidc' } as const;
/** Deciding a request is a person's call, with a fresh sign-in: never a key. */
const WRITE = {
  platform: 'platform:users',
  signIn: 'oidc',
  stepUp: { maxAgeSec: STEP_UP_SECONDS },
} as const;

/** Mount at /api/v1/platform. */
export const accessRequestRoutes = createRouter();
accessRequestRoutes.use('/access-requests/*', async (c, next) => {
  await next();
  c.header('cache-control', 'no-store');
});

register(
  accessRequestRoutes,
  TAG,
  {
    method: 'get',
    path: '/access-requests',
    summary: 'List requests to join PassBook',
    auth: READ,
    query: ListAccessRequestsQuerySchema,
    response: AccessRequestListSchema,
  },
  async (c) => c.json(await listRequests(serviceContext(c), c.req.valid('query'))),
);

register(
  accessRequestRoutes,
  TAG,
  {
    method: 'get',
    path: '/access-requests/{id}',
    summary: 'Get one request to join PassBook',
    auth: READ,
    params: IdParamSchema,
    response: AccessRequestDetailSchema,
    codes: ['ACCESS_REQUEST_NOT_FOUND'],
  },
  async (c) => c.json(await getRequest(serviceContext(c), c.req.valid('param').id)),
);

register(
  accessRequestRoutes,
  TAG,
  {
    method: 'post',
    path: '/access-requests/{id}/decline',
    summary: 'Decline a pending request, optionally telling the person',
    auth: WRITE,
    params: IdParamSchema,
    body: DeclineAccessRequestSchema,
    response: AccessRequestDetailSchema,
    codes: ['ACCESS_REQUEST_NOT_FOUND', 'ACCESS_REQUEST_NOT_PENDING'],
  },
  async (c) =>
    c.json(
      await declineRequest(
        serviceContext(c),
        platformActorOf(c, { scope: 'platform:users' }),
        c.req.valid('param').id,
        c.req.valid('json'),
      ),
    ),
);

register(
  accessRequestRoutes,
  TAG,
  {
    method: 'post',
    path: '/access-requests/{id}/reopen',
    summary: 'Reopen a declined request',
    auth: WRITE,
    params: IdParamSchema,
    response: AccessRequestDetailSchema,
    codes: ['ACCESS_REQUEST_NOT_FOUND', 'ACCESS_REQUEST_NOT_DECLINED', 'ACCESS_REQUEST_EXISTS'],
  },
  async (c) =>
    c.json(
      await reopenRequest(
        serviceContext(c),
        platformActorOf(c, { scope: 'platform:users' }),
        c.req.valid('param').id,
      ),
    ),
);

register(
  accessRequestRoutes,
  TAG,
  {
    method: 'delete',
    path: '/access-requests/{id}',
    summary: 'Delete a request in any state',
    auth: WRITE,
    params: IdParamSchema,
    status: 204,
    codes: ['ACCESS_REQUEST_NOT_FOUND'],
  },
  async (c) => {
    await deleteRequest(
      serviceContext(c),
      platformActorOf(c, { scope: 'platform:users' }),
      c.req.valid('param').id,
    );
    return new Response(null, { status: 204 });
  },
);
