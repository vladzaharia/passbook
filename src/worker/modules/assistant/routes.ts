import {
  AssistantStatusQuerySchema,
  AssistantStatusSchema,
} from '../../../shared/contracts/assistant.ts';
import { createRouter, register } from '../../platform/openapi.ts';
import { authOf, orgIdOf, svc, tenantAuthorityOf } from '../passes/http.ts';
import { assistantStatus } from './status.ts';

/** Mount at /api/v1/assistant. */
export const assistantRoutes = createRouter();

register(
  assistantRoutes,
  'assistant',
  {
    method: 'get',
    auth: { scope: 'templates:read', capability: 'templates:read' },
    path: '/status',
    summary: 'Whether the pass assistant is available to the organization, and its credits',
    query: AssistantStatusQuerySchema,
    response: AssistantStatusSchema,
  },
  async (c) => {
    const ctx = svc(c);
    const auth = authOf(c);
    const orgId = orgIdOf(auth, c.req.valid('query').orgId);
    await tenantAuthorityOf(ctx, auth, orgId, 'templates:read');
    return c.json(await assistantStatus(ctx, orgId));
  },
);
