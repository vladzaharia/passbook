import type { AssistantRun, AssistantThread } from '../../../shared/contracts/assistant.ts';
import { all, first, run } from '../../platform/db.ts';
import { NotFoundError } from '../../platform/errors.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { progressOf } from '../operations/progress.ts';
import { OperationCancelled } from '../operations/progress-types.ts';
import { getOwnThread } from './repo-ops.ts';
import { OPEN } from './repo-runs.ts';
import { settleRun } from './settle.ts';
import type { StoredDraft } from './tools/repo-draft.ts';

interface Raw {
  id: string;
  thread_id: string;
  kind: 'create' | 'modify';
  status: AssistantRun['status'];
  operation_id: string | null;
  phase: AssistantRun['phase'];
  phase_detail: string | null;
  interim_text: string | null;
  reserved_credits: number;
  credits_charged: number;
  draft: string | null;
  started_at: number;
  ended_at: number | null;
  created_by: string;
  result_template_id: string | null;
}

const SELECT = `SELECT r.id, r.thread_id, r.kind, r.status, r.operation_id, r.phase, r.phase_detail,
    r.interim_text, r.reserved_credits, r.credits_charged, r.draft, r.started_at, r.ended_at,
    t.created_by, t.result_template_id
  FROM ai_runs r JOIN ai_threads t ON t.id = r.thread_id AND t.org_id = r.org_id`;

/** The proposal of a closed modify run: the version it was made on and the ops it would save. */
export function proposalOf(row: Raw): AssistantRun['proposal'] {
  if (row.status !== 'proposal' || !row.draft) return null;
  const draft = JSON.parse(row.draft) as StoredDraft;
  return 'templateId' in draft.base
    ? { templateId: draft.base.templateId, baseVersion: draft.base.version, ops: draft.ops }
    : null;
}

/** A run of the caller's own: another member's run, or another org's, is not found. */
export async function loadOwnRun(
  ctx: ServiceContext,
  orgId: string,
  userId: string,
  id: string,
): Promise<Raw> {
  const row = await first<Raw>(ctx.env.DB, `${SELECT} WHERE r.org_id = ? AND r.id = ?`, [
    orgId,
    id,
  ]);
  if (!row || row.created_by !== userId)
    throw new NotFoundError('Run not found.', 'AI_RUN_NOT_FOUND');
  return row;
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
  resultTemplateId: row.result_template_id,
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
  userId: string,
  id: string,
): Promise<AssistantRun> {
  const row = await loadOwnRun(ctx, orgId, userId, id);
  if (row.status === 'queued' || row.status === 'running') {
    await settleRun(ctx, { orgId, runId: id, outcome: 'cancelled', stopReason: 'cancelled' });
    if (row.operation_id) await progressOf(ctx, row.operation_id, 1).fail(new OperationCancelled());
    try {
      await ctx.env.AI_ASSIST.get(id).then((w) => w.terminate());
    } catch {
      ctx.log.info('ai.run.terminate_skipped', { orgId, runId: id, code: 'AI_WORKFLOW_GONE' });
    }
  }
  return runDto(await loadOwnRun(ctx, orgId, userId, id));
}

export async function getThread(
  ctx: ServiceContext,
  orgId: string,
  userId: string,
  id: string,
): Promise<AssistantThread> {
  const thread = await getOwnThread(ctx.env.DB, orgId, userId, id);
  if (!thread) throw new NotFoundError('Thread not found.', 'AI_THREAD_NOT_FOUND');
  const [runs, rows] = await Promise.all([
    all<{ id: string; status: AssistantRun['status'] }>(
      ctx.env.DB,
      'SELECT id, status FROM ai_runs WHERE org_id = ? AND thread_id = ? ORDER BY started_at',
      [orgId, id],
    ),
    all<{ run_id: string; seq: number; role: string; content: string }>(
      ctx.env.DB,
      `SELECT run_id, seq, role, content FROM ai_run_messages WHERE org_id = ? AND thread_id = ?
         AND seq = 0 ORDER BY created_at`,
      [orgId, id],
    ),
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
  userId: string,
  id: string,
): Promise<void> {
  const thread = await getOwnThread(ctx.env.DB, orgId, userId, id);
  if (!thread) throw new NotFoundError('Thread not found.', 'AI_THREAD_NOT_FOUND');
  const db = ctx.env.DB;
  await run(db, 'DELETE FROM ai_run_messages WHERE org_id = ? AND thread_id = ?', [orgId, id]);
  await run(
    db,
    `UPDATE ai_runs SET draft = NULL, proposal = NULL, interim_text = NULL, phase_detail = NULL
     WHERE org_id = ? AND thread_id = ? AND status NOT IN ${OPEN}`,
    [orgId, id],
  );
  await run(db, 'UPDATE ai_threads SET title = NULL, purged_at = ? WHERE org_id = ? AND id = ?', [
    ctx.clock.now(),
    orgId,
    id,
  ]);
}
