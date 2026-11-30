import type { StartRun } from '../../../shared/contracts/assistant.ts';
import { ForbiddenError, NotFoundError } from '../../platform/errors.ts';
import { AiBudgetPausedError, AiUnavailableError } from '../../platform/errors-ai.ts';
import { UnavailableError } from '../../platform/errors-core.ts';
import { enforceRateLimit } from '../../platform/rate-limit.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { failStarted, startOrgOperation } from '../operations/start-org.ts';
import type { TenantPassWrite } from '../passes/http.ts';
import { type ReissuePrincipal, reissuePrincipalOf } from '../passes/repo-bulk-principal.ts';
import { checkImages, claimImages } from './images.ts';
import { putMessage } from './loop/repo-loop.ts';
import { ownerTag, principalTag as principalTagOf } from './owner.ts';
import { getOwnThread, setRunOperation } from './repo-ops.ts';
import { threadPrincipal } from './repo-read.ts';
import { reserveRun } from './reserve.ts';
import { settleRun } from './settle.ts';
import { assistantStatus } from './status.ts';
import { assertTemplateSlot } from './tools/apply.ts';
import { captureRunPrincipal, type KeyRunPrincipal } from './tools/authority.ts';
import { assertTestPass } from './tools/pass.ts';

export interface Started {
  runId: string;
  operationId: string;
}

/**
 * `POST /assistant/runs` (architecture 2a): availability, the template limit, the rate limits, the
 * reservation, the captured principal, the tracked operation, then the Workflow. Every refusal comes
 * before the reservation row, so a refused start holds no credit. A session runs as its member; a
 * Test key runs as its creator (`captureRunPrincipal`).
 */
export async function startAssistantRun(
  ctx: ServiceContext,
  authority: TenantPassWrite,
  body: StartRun,
  idempotencyKey: string | null,
): Promise<Started> {
  const { orgId } = authority;
  const principal = await captureRunPrincipal(
    ctx,
    orgId,
    (await reissuePrincipalOf(ctx.env.DB, authority, undefined)) as ReissuePrincipal,
  );
  const userId =
    principal.kind === 'api_key'
      ? (principal as KeyRunPrincipal).creator?.userId
      : principal.userId;
  if (!userId) throw new ForbiddenError();
  await enforceRateLimit(ctx.env, 'RL_AI_RUN', `user:${userId}`);
  await enforceRateLimit(ctx.env, 'RL_AI_RUN', `org:${orgId}`);
  const status = await assistantStatus(ctx, orgId);
  if (!status.available)
    throw status.reason === 'budget_paused' ? new AiBudgetPausedError() : new AiUnavailableError();
  const owner = { userId, keyId: principal.kind === 'api_key' ? principal.keyId : null };
  const images = await checkImages(ctx, orgId, owner, body.imageAssetIds ?? []);
  const found = body.threadId ? await getOwnThread(ctx.env.DB, orgId, userId, body.threadId) : null;
  // The caller proved the capability of the body's target; a thread of another kind or target is not theirs to continue here.
  if (
    found &&
    (found.targetKind !== body.target.kind ||
      found.targetId !== (body.target.kind === 'new' ? null : body.target.id))
  )
    throw new NotFoundError('Thread not found.', 'AI_THREAD_NOT_FOUND');
  const existing = found;
  if (existing) {
    const starter = ownerTag(owner);
    const owned = principalTagOf(await threadPrincipal(ctx.env.DB, orgId, existing.id), userId);
    if (owned !== starter) throw new NotFoundError('Thread not found.', 'AI_THREAD_NOT_FOUND');
  }
  if (body.threadId && !existing)
    // A thread of another member or org is as absent as one that never was; the reservation also refuses it.
    ctx.log.info('ai.thread.unknown', { orgId, code: 'AI_THREAD_NOT_FOUND' });
  const target = existing
    ? { kind: existing.targetKind, id: existing.targetId }
    : body.target.kind === 'template'
      ? { kind: 'template' as const, id: body.target.id }
      : body.target.kind === 'pass'
        ? { kind: 'pass' as const, id: body.target.id }
        : { kind: 'new' as const, id: null };
  if (target.kind === 'pass') await assertTestPass(ctx, orgId, principal, target.id as string);
  const kind = target.kind === 'new' ? 'create' : 'modify';
  if (kind === 'create') await assertTemplateSlot(ctx, orgId);
  const thread = {
    id: body.threadId ?? ctx.ids.id(),
    targetKind: target.kind,
    targetId: target.id,
  };

  const reservation = await reserveRun(ctx, {
    orgId,
    userId,
    kind,
    thread,
    principal: JSON.stringify(principal),
    idempotencyKey,
  });
  const { runId } = reservation;
  await claimImages(ctx, orgId, runId, images);
  await putMessage(ctx.env.DB, {
    id: ctx.ids.id(),
    orgId,
    runId,
    threadId: reservation.threadId,
    now: ctx.clock.now(),
    seq: 0,
    role: 'user',
    content: body.message,
  });
  const op = await startOrgOperation(
    ctx,
    { type: 'user', id: userId },
    { kind: 'assistant.run', orgId, mode: 'test', workflowInstanceId: runId },
  );
  await setRunOperation(ctx.env.DB, orgId, runId, op.id);
  try {
    await ctx.env.AI_ASSIST.create({ id: runId, params: { orgId, runId } });
  } catch (error) {
    ctx.log.error('ai.run.start_failed', { orgId, runId, code: 'WORKFLOW_START_FAILED', error });
    await settleRun(ctx, { orgId, runId, outcome: 'failed', stopReason: 'start' });
    await failStarted(
      ctx,
      op,
      new UnavailableError('The assistant did not start.', 'WORKFLOW_START'),
    );
    throw new UnavailableError('The assistant did not start. Try again.', 'WORKFLOW_START');
  }
  return { runId, operationId: op.id };
}
