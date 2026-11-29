import {
  AssistantStatusQuerySchema,
  AssistantStatusSchema,
} from '../../../shared/contracts/assistant.ts';
import { createRouter, register } from '../../platform/openapi.ts';
import { authOf, orgIdOf, svc, tenantAuthorityOf } from '../passes/http.ts';
import { registerAssistantRuns } from './routes-runs.ts';
import { registerAssistantThreads } from './routes-threads.ts';
import { assistantStatus } from './status.ts';

/** Mount at /api/v1/assistant. */
export const assistantRoutes = createRouter();

register(
  assistantRoutes,
  'assistant',
  {
    method: 'get',
    auth: { scope: 'org:read', capability: 'org:read' },
    path: '/status',
    summary: 'Whether the pass assistant is available to the organization, and its credits',
    query: AssistantStatusQuerySchema,
    response: AssistantStatusSchema,
  },
  async (c) => {
    const ctx = svc(c);
    const auth = authOf(c);
    const orgId = orgIdOf(auth, c.req.valid('query').orgId);
    await tenantAuthorityOf(ctx, auth, orgId, 'org:read');
    return c.json(await assistantStatus(ctx, orgId));
  },
);

registerAssistantRuns(assistantRoutes);
registerAssistantThreads(assistantRoutes);
