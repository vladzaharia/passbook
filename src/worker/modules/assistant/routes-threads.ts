import {
  AssistantStatusQuerySchema,
  AssistantThreadSchema,
  DeleteThreadResponseSchema,
  ThreadIdParamSchema,
} from '../../../shared/contracts/assistant.ts';
import { type createRouter, register } from '../../platform/openapi.ts';
import { authOf, orgIdOf, svc, tenantAuthorityOf } from '../passes/http.ts';
import { deleteThread, getThread } from './service-run.ts';
import { keyRunUnsupported } from './tools/authority.ts';

type Router = ReturnType<typeof createRouter>;

const READ = { scope: 'templates:read', capability: 'templates:read' } as const;
const WRITE = { scope: 'templates:write', capability: 'templates:author' } as const;

async function callerOf(
  c: Parameters<typeof authOf>[0],
  requested: string | undefined,
  capability: 'templates:read' | 'templates:author',
) {
  const ctx = svc(c);
  const auth = authOf(c);
  if (auth.kind !== 'session') throw keyRunUnsupported();
  const orgId = orgIdOf(auth, requested);
  await tenantAuthorityOf(ctx, auth, orgId, capability);
  return { ctx, orgId, userId: auth.userId };
}

/** Threads are the creator's own: another member, or an admin, gets 404. */
export function registerAssistantThreads(router: Router): void {
  register(
    router,
    'assistant',
    {
      method: 'get',
      auth: READ,
      path: '/threads/{id}',
      summary: "A thread of the caller's: its runs and messages",
      params: ThreadIdParamSchema,
      query: AssistantStatusQuerySchema,
      response: AssistantThreadSchema,
      codes: ['AI_THREAD_NOT_FOUND', 'AI_KEY_RUN_UNSUPPORTED'],
    },
    async (c) => {
      const { ctx, orgId, userId } = await callerOf(
        c,
        c.req.valid('query').orgId,
        'templates:read',
      );
      return c.json(await getThread(ctx, orgId, userId, c.req.valid('param').id));
    },
  );

  register(
    router,
    'assistant',
    {
      method: 'delete',
      auth: WRITE,
      path: '/threads/{id}',
      summary: "Delete a thread of the caller's; its text is purged now",
      params: ThreadIdParamSchema,
      query: AssistantStatusQuerySchema,
      response: DeleteThreadResponseSchema,
      codes: ['AI_THREAD_NOT_FOUND', 'AI_RUN_ACTIVE', 'AI_KEY_RUN_UNSUPPORTED'],
    },
    async (c) => {
      const { ctx, orgId, userId } = await callerOf(
        c,
        c.req.valid('query').orgId,
        'templates:author',
      );
      await deleteThread(ctx, orgId, userId, c.req.valid('param').id);
      return c.json({ ok: true as const });
    },
  );
}
