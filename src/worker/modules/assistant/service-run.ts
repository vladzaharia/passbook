import type { AssistantRun, AssistantThread } from '../../../shared/contracts/assistant.ts';
import { NotFoundError } from '../../platform/errors.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { progressOf } from '../operations/progress.ts';
import { OperationCancelled } from '../operations/progress-types.ts';
import { assertOwns, proveOwner, type RunOwner } from './owner.ts';
import { getOwnThread } from './repo-ops.ts';
import {
  getRunRow,
  purgeThread,
  type Raw,
  threadMessages,
  threadPrincipal,
  threadRuns,
} from './repo-read.ts';
import { settleRun } from './settle.ts';
import type { StoredDraft } from './tools/repo-draft.ts';

/** The proposal of a closed modify run: the version it was made on and the ops it would save. */
export function proposalOf(row: Raw): AssistantRun['proposal'] {
  if (row.status !== 'proposal' || !row.draft) return null;
  const draft = JSON.parse(row.draft) as StoredDraft;
  if ('passId' in draft.base)
    return {
      kind: 'pass',
      passId: draft.base.passId,
      baseRevision: draft.base.revision,
      changes: draft.changes ?? [],
    };
  return 'templateId' in draft.base
    ? {
        kind: 'template',
        templateId: draft.base.templateId,
        baseVersion: draft.base.version,
        ops: draft.ops,
      }
    : null;
}

/** The targets a `question` run waits on the member to confirm. */
export function linksOf(row: Raw): string[] {
  if (row.status !== 'question' || !row.draft) return [];
  return (JSON.parse(row.draft) as StoredDraft).links ?? [];
}

/** A run of the caller's own (member or key): anyone else's, or another org's, is not found. */
export async function loadOwnRun(
  ctx: ServiceContext,
  orgId: string,
  owner: RunOwner,
  id: string,
): Promise<Raw> {
  const row = await getRunRow(ctx.env.DB, orgId, id);
  if (!row || !assertOwns(owner, row.principal, row.created_by))
    throw new NotFoundError('Run not found.', 'AI_RUN_NOT_FOUND');
  await proveOwner(ctx, orgId, owner, row.principal);
  return row;
}

/** What a finished create made, from the draft's apply progress. */
export function resultOf(row: Raw): AssistantRun['result'] {
  if (!row.result_template_id || !row.draft) return null;
  const applied = (JSON.parse(row.draft) as StoredDraft).applied;
  return {
    templateId: row.result_template_id,
    testReleaseId: applied?.releaseId ?? null,
    testPassId: applied?.passId ?? null,
  };
}

export const runDto = (row: Raw): AssistantRun => ({
  id: row.id,
  threadId: row.thread_id,
  kind: row.kind,
  status: row.status,
  operationId: row.operation_id,
  phase: row.phase,
  phaseDetail: row.phase_detail,
  interim: row.interim_text,
  credits: { reserved: row.reserved_credits, charged: row.credits_charged },
  proposal: proposalOf(row),
  links: linksOf(row),
  resultTemplateId: row.result_template_id,
  result: resultOf(row),
  preview: null,
  summary: null,
  startedAt: row.started_at,
  endedAt: row.ended_at,
});

/**
 * Stops a run the caller started and charges what it used (the refund table's `cancelled`). The
 * Workflow finds the closed run at its next step and stops; the tracked operation ends cancelled.
 */
export async function cancelRun(
  ctx: ServiceContext,
  orgId: string,
  owner: RunOwner,
  id: string,
): Promise<AssistantRun> {
  const row = await loadOwnRun(ctx, orgId, owner, id);
  if (row.status === 'queued' || row.status === 'running') {
    await settleRun(ctx, { orgId, runId: id, outcome: 'cancelled', stopReason: 'cancelled' });
    if (row.operation_id) await progressOf(ctx, row.operation_id, 1).fail(new OperationCancelled());
    try {
      await ctx.env.AI_ASSIST.get(id).then((w) => w.terminate());
    } catch {
      ctx.log.info('ai.run.terminate_skipped', { orgId, runId: id, code: 'AI_WORKFLOW_GONE' });
    }
  }
  return runDto(await loadOwnRun(ctx, orgId, owner, id));
}

async function ownThread(ctx: ServiceContext, orgId: string, owner: RunOwner, id: string) {
  const thread = await getOwnThread(ctx.env.DB, orgId, owner.userId, id);
  const principal = thread ? await threadPrincipal(ctx.env.DB, orgId, id) : null;
  if (!thread || !assertOwns(owner, principal, thread.createdBy))
    throw new NotFoundError('Thread not found.', 'AI_THREAD_NOT_FOUND');
  await proveOwner(ctx, orgId, owner, principal);
  return thread;
}

export async function getThread(
  ctx: ServiceContext,
  orgId: string,
  owner: RunOwner,
  id: string,
): Promise<AssistantThread> {
  const thread = await ownThread(ctx, orgId, owner, id);
  const [runs, rows] = await Promise.all([
    threadRuns(ctx.env.DB, orgId, id),
    threadMessages(ctx.env.DB, orgId, id),
  ]);
  return {
    id: thread.id,
    title: thread.title,
    targetKind: thread.targetKind,
    targetId: thread.targetId,
    resultTemplateId: thread.resultTemplateId,
    createdAt: thread.createdAt,
    lastActivityAt: thread.lastActivityAt,
    runs,
    messages: rows.map((m) => ({ runId: m.run_id, role: 'user' as const, text: m.content })),
  };
}

/** Purges the thread's text now: messages, drafts, proposals and the title. Usage metadata stays. */
export async function deleteThread(
  ctx: ServiceContext,
  orgId: string,
  owner: RunOwner,
  id: string,
): Promise<void> {
  await ownThread(ctx, orgId, owner, id);
  await purgeThread(ctx.env.DB, orgId, id, ctx.clock.now());
}
