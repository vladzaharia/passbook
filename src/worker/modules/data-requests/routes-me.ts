import { IdParamSchema } from '../../../shared/contracts/common.ts';
import {
  CreateDataRequestSchema,
  MyDataRequestListSchema,
  MyDataRequestSchema,
} from '../../../shared/contracts/data-requests.ts';
import { currentUserId, requireHolderSession } from '../../platform/auth.ts';
import { limitBody } from '../../platform/body-limit.ts';
import { createRouter, guard, register } from '../../platform/openapi.ts';
import { serviceContext } from '../../platform/service-context.ts';
import { createMyDataRequest, myDataRequests, withdrawMyDataRequest } from './service-holder.ts';

/** A holder's own data requests: /api/v1/me/data-requests. */
export const myDataRequestRoutes = createRouter();
guard(myDataRequestRoutes, requireHolderSession);
myDataRequestRoutes.use('*', limitBody(8 * 1024));

register(
  myDataRequestRoutes,
  'me',
  {
    method: 'get',
    path: '/',
    summary: 'My data requests',
    response: MyDataRequestListSchema,
  },
  async (c) => c.json(await myDataRequests(serviceContext(c), currentUserId(c))),
);

register(
  myDataRequestRoutes,
  'me',
  {
    method: 'post',
    path: '/',
    summary: 'Ask an organization for my data or its erasure',
    body: CreateDataRequestSchema,
    status: 201,
    response: MyDataRequestSchema,
  },
  async (c) =>
    c.json(
      await createMyDataRequest(serviceContext(c), currentUserId(c), c.req.valid('json')),
      201,
    ),
);

register(
  myDataRequestRoutes,
  'me',
  {
    method: 'post',
    path: '/{id}/withdraw',
    summary: 'Withdraw my open data request',
    params: IdParamSchema,
    response: MyDataRequestSchema,
  },
  async (c) =>
    c.json(
      await withdrawMyDataRequest(serviceContext(c), currentUserId(c), c.req.valid('param').id),
    ),
);
