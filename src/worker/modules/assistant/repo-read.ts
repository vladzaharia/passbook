import type { AssistantRun } from '../../../shared/contracts/assistant.ts';
import { all, first, run } from '../../platform/db.ts';
import { OPEN } from './repo-runs.ts';

export interface Raw {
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
  principal: string | null;
  result_template_id: string | null;
  target_kind: 'template' | 'pass' | 'new';
}

const SELECT = `SELECT r.id, r.thread_id, r.kind, r.status, r.operation_id, r.phase, r.phase_detail,
    r.interim_text, r.reserved_credits, r.credits_charged, r.draft, r.started_at, r.ended_at,
    t.created_by, r.principal, t.result_template_id, t.target_kind
  FROM ai_runs r JOIN ai_threads t ON t.id = r.thread_id AND t.org_id = r.org_id`;

export const getRunRow = (db: D1Database, orgId: string, id: string) =>
  first<Raw>(db, `${SELECT} WHERE r.org_id = ? AND r.id = ?`, [orgId, id]);

export const threadRuns = (db: D1Database, orgId: string, threadId: string) =>
  all<{ id: string; status: AssistantRun['status'] }>(
    db,
    'SELECT id, status FROM ai_runs WHERE org_id = ? AND thread_id = ? ORDER BY started_at',
    [orgId, threadId],
  );

export const threadMessages = (db: D1Database, orgId: string, threadId: string) =>
  all<{ run_id: string; content: string }>(
    db,
    `SELECT run_id, content FROM ai_run_messages WHERE org_id = ? AND thread_id = ? AND seq = 0
     ORDER BY created_at`,
    [orgId, threadId],
  );

export async function purgeThread(
  db: D1Database,
  orgId: string,
  threadId: string,
  now: number,
): Promise<void> {
  await run(db, 'DELETE FROM ai_run_messages WHERE org_id = ? AND thread_id = ?', [
    orgId,
    threadId,
  ]);
  await run(
    db,
    `UPDATE ai_runs SET draft = NULL, proposal = NULL, interim_text = NULL, phase_detail = NULL
     WHERE org_id = ? AND thread_id = ? AND status NOT IN ${OPEN}`,
    [orgId, threadId],
  );
  await run(db, 'UPDATE ai_threads SET title = NULL, purged_at = ? WHERE org_id = ? AND id = ?', [
    now,
    orgId,
    threadId,
  ]);
}

/** The stored principal of a thread's first run: who started the thread. */
export const threadPrincipal = async (db: D1Database, orgId: string, threadId: string) =>
  (
    await first<{ principal: string | null }>(
      db,
      'SELECT principal FROM ai_runs WHERE org_id = ? AND thread_id = ? ORDER BY started_at LIMIT 1',
      [orgId, threadId],
    )
  )?.principal ?? null;
