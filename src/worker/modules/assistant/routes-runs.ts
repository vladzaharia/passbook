import {
  ApplyRunResponseSchema,
  AssistantRunSchema,
  AssistantStatusQuerySchema,
  RunIdParamSchema,
  StartRunResponseSchema,
  StartRunSchema,
} from '../../../shared/contracts/assistant.ts';
import type { AuthContext } from '../../platform/auth.ts';
import { idempotencyKeyHeader, idempotentJson, principalOf } from '../../platform/idempotency.ts';
import { type createRouter, register } from '../../platform/openapi.ts';
import { authOf, orgIdOf, svc, tenantAuthorityOf } from '../passes/http.ts';
import { applyProposal } from './service-apply.ts';
import { cancelRun, loadOwnRun, runDto } from './service-run.ts';
import { startAssistantRun } from './service-start.ts';
import { keyRunUnsupported } from './tools/authority.ts';

type Router = ReturnType<typeof createRouter>;
type C = Parameters<typeof authOf>[0] & { req: { valid(t: 'query'): { orgId?: string } } };

const WRITE = { scope: 'templates:write', capability: 'templates:author' } as const;
const READ = { scope: 'templates:read', capability: 'templates:author' } as const;

/** A run belongs to a signed-in member; a key gets the typed refusal (the key principal comes later). */
function sessionOf(auth: AuthContext): Extract<AuthContext, { kind: 'session' }> {
  if (auth.kind !== 'session') throw keyRunUnsupported();
  return auth;
}

export function registerAssistantRuns(router: Router): void {
  register(
    router,
    'assistant',
    {
      method: 'post',
      auth: WRITE,
      path: '/runs',
      summary:
        'Start an assistant run that creates a template or proposes edits to one (Idempotency-Key)',
      body: StartRunSchema,
      response: StartRunResponseSchema,
      status: 202,
      codes: [
        'AI_UNAVAILABLE',
        'AI_BUDGET_PAUSED',
        'AI_CREDITS_EXHAUSTED',
        'AI_DAILY_LIMIT',
        'AI_RUN_ACTIVE',
        'AI_THREAD_NOT_FOUND',
        'AI_KEY_RUN_UNSUPPORTED',
        'AI_IMAGES_UNSUPPORTED',
        'FEATURE_LIMIT',
        'RATE_LIMITED',
      ],
    },
    async (c) => {
      const ctx = svc(c);
      const auth = authOf(c);
      const body = c.req.valid('json');
      const session = sessionOf(auth);
      const orgId = orgIdOf(auth, body.orgId);
      const authority = await tenantAuthorityOf(ctx, auth, orgId, 'templates:author');
      if (authority.kind !== 'session') throw keyRunUnsupported();
      const key = idempotencyKeyHeader(c.req.header('idempotency-key')) ?? null;
      return idempotentJson(
        c,
        ctx,
        { orgId, mode: 'test', principal: principalOf(session), body },
        202,
        () => startAssistantRun(ctx, authority, body, key),
      );
    },
  );

  register(
    router,
    'assistant',
    {
      method: 'get',
      auth: READ,
      path: '/runs/{id}',
      summary: 'Where a run is: phase, credits and its proposal',
      params: RunIdParamSchema,
      query: AssistantStatusQuerySchema,
      response: AssistantRunSchema,
      codes: ['AI_RUN_NOT_FOUND', 'AI_KEY_RUN_UNSUPPORTED'],
    },
    async (c) => {
      const ctx = svc(c);
      const auth = sessionOf(authOf(c));
      const orgId = orgIdOf(auth, c.req.valid('query').orgId);
      await tenantAuthorityOf(ctx, auth, orgId, 'templates:author');
      return c.json(runDto(await loadOwnRun(ctx, orgId, auth.userId, c.req.valid('param').id)));
    },
  );

  register(
    router,
    'assistant',
    {
      method: 'post',
      auth: WRITE,
      path: '/runs/{id}/cancel',
      summary: 'Stop a run; the credits it used are charged',
      params: RunIdParamSchema,
      query: AssistantStatusQuerySchema,
      response: AssistantRunSchema,
      codes: ['AI_RUN_NOT_FOUND', 'AI_KEY_RUN_UNSUPPORTED'],
    },
    async (c) => {
      const ctx = svc(c);
      const auth = sessionOf(authOf(c));
      const orgId = orgIdOf(auth, c.req.valid('query').orgId);
      await tenantAuthorityOf(ctx, auth, orgId, 'templates:author');
      return c.json(await cancelRun(ctx, orgId, auth.userId, c.req.valid('param').id));
    },
  );

  register(
    router,
    'assistant',
    {
      method: 'post',
      auth: WRITE,
      path: '/runs/{id}/apply',
      summary: "Save the run's proposal to the template as the caller",
      params: RunIdParamSchema,
      query: AssistantStatusQuerySchema,
      response: ApplyRunResponseSchema,
      codes: ['AI_RUN_NOT_FOUND', 'AI_PROPOSAL_STALE', 'AI_NO_PROPOSAL', 'AI_KEY_RUN_UNSUPPORTED'],
    },
    async (c) => {
      const ctx = svc(c);
      const auth = sessionOf(authOf(c));
      const orgId = orgIdOf(auth, c.req.valid('query').orgId);
      return c.json(await applyProposal(ctx, auth, orgId, c.req.valid('param').id));
    },
  );
}
