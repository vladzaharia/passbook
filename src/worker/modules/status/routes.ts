import {
  CursorQuerySchema,
  StatusQuerySchema,
  StatusResponseSchema,
  WorkflowRunListSchema,
} from '../../../shared/contracts/index.ts';
import { createRouter, register } from '../../platform/openapi.ts';
import { serviceContext } from '../../platform/service-context.ts';
import { statusIncidentRoutes } from './routes-incidents.ts';
import { getStatus, listWorkflowRuns } from './service.ts';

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
    return c.json(await getStatus(serviceContext(c), { fresh: fresh === '1' }));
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
  async (c) => c.json(await listWorkflowRuns(serviceContext(c))),
);
statusRoutes.route('/', statusIncidentRoutes);
