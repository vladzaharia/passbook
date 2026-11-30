import {
  AssistantStatusQuerySchema,
  AssistantThreadSchema,
  DeleteThreadResponseSchema,
  ThreadIdParamSchema,
} from '../../../shared/contracts/assistant.ts';
import { type createRouter, register } from '../../platform/openapi.ts';
import { authOf, orgIdOf, svc } from '../passes/http.ts';
import { ownerOf } from './owner.ts';
import { deleteThread, getThread } from './service-run.ts';

type Router = ReturnType<typeof createRouter>;

// A key reaches its own threads through the scopes it started them with.
const READ = { scope: 'templates:write', capability: 'templates:author' } as const;

const WRITE = { scope: 'templates:write', capability: 'templates:author' } as const;

async function callerOf(
  c: Parameters<typeof authOf>[0],
  requested: string | undefined,
  capability: 'templates:author',
) {
  const ctx = svc(c);
  const auth = authOf(c);
  const orgId = orgIdOf(auth, requested);
  return { ctx, orgId, owner: await ownerOf(ctx, auth, orgId, capability) };
}

/** Threads are their starter's own (a member, or the key that started them): anyone else gets 404. */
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
      codes: ['AI_THREAD_NOT_FOUND', 'AI_KEY_SCOPE_MISSING', 'KEY_TEST_ONLY'],
    },
    async (c) => {
      const { ctx, orgId, owner } = await callerOf(
        c,
        c.req.valid('query').orgId,
        'templates:author',
      );
      return c.json(await getThread(ctx, orgId, owner, c.req.valid('param').id));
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
      codes: ['AI_THREAD_NOT_FOUND', 'AI_RUN_ACTIVE', 'AI_KEY_SCOPE_MISSING', 'KEY_TEST_ONLY'],
    },
    async (c) => {
      const { ctx, orgId, owner } = await callerOf(
        c,
        c.req.valid('query').orgId,
        'templates:author',
      );
      await deleteThread(ctx, orgId, owner, c.req.valid('param').id);
      return c.json({ ok: true as const });
    },
  );
}
