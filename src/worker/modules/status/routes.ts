import {
  CursorQuerySchema,
  StatusQuerySchema,
  StatusResponseSchema,
  WorkflowRunListSchema,
} from '../../../shared/contracts/index.ts';
import { createRouter, register } from '../../platform/openapi.ts';
import { serviceContext } from '../../platform/service-context.ts';
import { statusIncidentRoutes } from './routes-incidents.ts';
import { getStatus, listWorkflowRuns, statusFor } from './service.ts';

export const statusRoutes = createRouter();

register(
  statusRoutes,
  'status',
  {
    method: 'get',
    auth: { platform: 'platform:status', key: true },
    path: '/',
    summary: 'Component health',
    query: StatusQuerySchema,
    response: StatusResponseSchema,
  },
  async (c) => {
    const { fresh } = c.req.valid('query');
    const auth = c.var.auth;
    const status = await getStatus(serviceContext(c), { fresh: fresh === '1' });
    return c.json(statusFor(status, auth?.kind === 'api_key' && auth.orgId === null));
  },
);
register(
  statusRoutes,
  'status',
  {
    method: 'get',
    auth: { platform: 'platform:status', key: true },
    path: '/workflows',
    summary: 'Recent workflow runs',
    query: CursorQuerySchema,
    response: WorkflowRunListSchema,
  },
  async (c) => {
    const auth = c.var.auth;
    return c.json(
      await listWorkflowRuns(serviceContext(c), auth?.kind === 'api_key' && auth.orgId === null),
    );
  },
);
statusRoutes.route('/', statusIncidentRoutes);
