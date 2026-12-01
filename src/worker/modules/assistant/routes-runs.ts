import {
  ApplyRunResponseSchema,
  AssistantRunSchema,
  AssistantStatusQuerySchema,
  RunIdParamSchema,
  StartRunResponseSchema,
  StartRunSchema,
  UploadImageResponseSchema,
  UploadImageSchema,
} from '../../../shared/contracts/assistant.ts';
import { ForbiddenError } from '../../platform/errors.ts';
import { idempotencyKeyHeader, idempotentJson, principalOf } from '../../platform/idempotency.ts';
import { type createRouter, register } from '../../platform/openapi.ts';
import { authOf, orgIdOf, svc, tenantAuthorityOf } from '../passes/http.ts';
import { uploadImage } from './images.ts';
import { ownerOf, ownerOfRun, proveRunCapability, runCapability } from './owner.ts';
import { applyProposal } from './service-apply.ts';
import { cancelRun, loadOwnRun } from './service-run.ts';
import { startAssistantRun } from './service-start.ts';
import { runView } from './service-view.ts';

type Router = ReturnType<typeof createRouter>;

// No capability on the route: a pass run needs `passes:operate` and a template run `templates:author`, so
// each handler proves the one its target needs (`runCapability`). A key holds templates:write only.
const WRITE = { scope: 'templates:write' } as const;
// A key reads its own run through the scopes it started it with.
const READ = { scope: 'templates:write' } as const;

export function registerAssistantRuns(router: Router): void {
  register(
    router,
    'assistant',
    {
      method: 'post',
      auth: WRITE,
      path: '/images',
      summary: 'Add a PNG (at most 2 MB) for a run to use; pass its id in imageAssetIds',
      body: UploadImageSchema,
      response: UploadImageResponseSchema,
      status: 201,
      codes: [
        'AI_IMAGE_INVALID',
        'AI_IMAGE_TYPE',
        'AI_IMAGE_TOO_LARGE',
        'AI_IMAGE_TOO_MANY',
        'AI_KEY_SCOPE_MISSING',
        'KEY_TEST_ONLY',
      ],
    },
    async (c) => {
      const ctx = svc(c);
      const auth = authOf(c);
      const body = c.req.valid('json');
      const orgId = orgIdOf(auth, body.orgId);
      const owner = await ownerOf(ctx, auth, orgId, 'templates:author');
      return c.json(await uploadImage(ctx, orgId, owner, body.data), 201);
    },
  );

  register(
    router,
    'assistant',
    {
      method: 'post',
      auth: WRITE,
      path: '/runs',
      summary:
        'Start an assistant run that creates a template, or proposes edits to a template or a Test pass (Idempotency-Key)',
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
        'AI_PRINCIPAL_UNSUPPORTED',
        'PASS_NOT_FOUND',
        'TEMPLATE_NOT_FOUND',
        'AI_PASS_FORBIDDEN',
        'AI_KEY_SCOPE_MISSING',
        'KEY_TEST_ONLY',
        'AI_IMAGE_NOT_FOUND',
        'AI_IMAGE_DUPLICATE',
        'FEATURE_LIMIT',
        'RATE_LIMITED',
      ],
    },
    async (c) => {
      const ctx = svc(c);
      const auth = authOf(c);
      const body = c.req.valid('json');
      const orgId = orgIdOf(auth, body.orgId);
      // The route table gives a key templates:write only, which does not reach a pass: a key never runs on one.
      if (body.target.kind === 'pass' && auth.kind !== 'session')
        throw new ForbiddenError(
          'The pass assistant changes a pass as a signed-in member, not a key.',
          'AI_PRINCIPAL_UNSUPPORTED',
        );
      const authority = await tenantAuthorityOf(ctx, auth, orgId, runCapability(body.target.kind));
      const key = idempotencyKeyHeader(c.req.header('idempotency-key')) ?? null;
      return idempotentJson(
        c,
        ctx,
        { orgId, mode: 'test', principal: principalOf(auth), body },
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
      codes: ['AI_RUN_NOT_FOUND', 'AI_KEY_SCOPE_MISSING', 'KEY_TEST_ONLY'],
    },
    async (c) => {
      const ctx = svc(c);
      const auth = authOf(c);
      const orgId = orgIdOf(auth, c.req.valid('query').orgId);
      const owner = await ownerOfRun(ctx, auth, orgId);
      const row = await loadOwnRun(ctx, orgId, owner, c.req.valid('param').id);
      await proveRunCapability(ctx, auth, orgId, row.target_kind);
      return c.json(await runView(ctx, orgId, row));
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
      codes: ['AI_RUN_NOT_FOUND', 'AI_KEY_SCOPE_MISSING', 'KEY_TEST_ONLY'],
    },
    async (c) => {
      const ctx = svc(c);
      const auth = authOf(c);
      const orgId = orgIdOf(auth, c.req.valid('query').orgId);
      const owner = await ownerOfRun(ctx, auth, orgId);
      const id = c.req.valid('param').id;
      await proveRunCapability(
        ctx,
        auth,
        orgId,
        (await loadOwnRun(ctx, orgId, owner, id)).target_kind,
      );
      return c.json(await cancelRun(ctx, orgId, owner, id));
    },
  );

  register(
    router,
    'assistant',
    {
      method: 'post',
      auth: WRITE,
      path: '/runs/{id}/apply',
      summary: "Save the run's proposal to the template or Test pass as the caller",
      params: RunIdParamSchema,
      query: AssistantStatusQuerySchema,
      response: ApplyRunResponseSchema,
      codes: [
        'AI_RUN_NOT_FOUND',
        'AI_PROPOSAL_STALE',
        'AI_NO_PROPOSAL',
        'AI_PRINCIPAL_UNSUPPORTED',
        'PASS_NOT_FOUND',
        'TEMPLATE_NOT_FOUND',
        'AI_KEY_SCOPE_MISSING',
        'KEY_TEST_ONLY',
      ],
    },
    async (c) => {
      const ctx = svc(c);
      const auth = authOf(c);
      const orgId = orgIdOf(auth, c.req.valid('query').orgId);
      return c.json(await applyProposal(ctx, auth, orgId, c.req.valid('param').id));
    },
  );
}
