import type { Context } from 'hono';
import { IdParamSchema } from '../../../shared/contracts/common.ts';
import {
  CreateDataRequestSchema,
  MyDataRequestListSchema,
  MyDataRequestOrgsSchema,
  MyDataRequestSchema,
} from '../../../shared/contracts/data-requests.ts';
import { currentUserId, requireHolderSession } from '../../platform/auth.ts';
import { limitBody } from '../../platform/body-limit.ts';
import type { AppBindings } from '../../platform/context.ts';
import { createRouter, guard, register } from '../../platform/openapi.ts';
import { serviceContext } from '../../platform/service-context.ts';
import { registerProfilePrivacy } from './routes-profile.ts';
import {
  createMyDataRequest,
  myDataRequestOrgs,
  myDataRequests,
  myExport,
  withdrawMyDataRequest,
} from './service-holder.ts';

const sessionId = (c: Context<AppBindings>) =>
  c.var.auth?.kind === 'session' ? c.var.auth.sessionId : '';

/** A holder's own data requests: /api/v1/me/data-requests. */
export const myDataRequestRoutes = createRouter();
guard(myDataRequestRoutes, requireHolderSession);
myDataRequestRoutes.use('*', limitBody(8 * 1024));
registerProfilePrivacy(myDataRequestRoutes);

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
    method: 'get',
    path: '/orgs',
    summary: 'Organizations I hold a pass in, voided passes included',
    response: MyDataRequestOrgsSchema,
  },
  async (c) => c.json(await myDataRequestOrgs(serviceContext(c), currentUserId(c))),
);

register(
  myDataRequestRoutes,
  'me',
  {
    method: 'get',
    path: '/{id}/export',
    summary: 'Download my finished export, as a JSON file for 7 days',
    params: IdParamSchema,
  },
  async (c) => myExport(serviceContext(c), currentUserId(c), c.req.valid('param').id),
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
      await createMyDataRequest(
        serviceContext(c),
        currentUserId(c),
        sessionId(c),
        c.req.valid('json'),
      ),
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
      await withdrawMyDataRequest(
        serviceContext(c),
        currentUserId(c),
        sessionId(c),
        c.req.valid('param').id,
      ),
    ),
);
