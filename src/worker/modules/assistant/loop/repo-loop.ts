import { all, first, run } from '../../../platform/db.ts';
import { OPEN, type RunKind } from '../repo-runs.ts';

export type Phase = 'reading' | 'choosing' | 'drafting' | 'checking' | 'making' | 'ready';

export interface LoopRun {
  open: boolean;
  status: string;
  kind: RunKind;
  threadId: string;
  userId: string;
  principal: string | null;
  reservedCredits: number;
  targetKind: 'new' | 'template' | 'pass';
  targetId: string | null;
}

/** The run with its thread, for the loop's own steps. Null when the run does not exist for the org. */
export async function getLoopRun(
  db: D1Database,
  orgId: string,
  runId: string,
): Promise<LoopRun | null> {
  const row = await first<{
    status: string;
    kind: RunKind;
    thread_id: string;
    principal: string | null;
    reserved_credits: number;
    created_by: string;
    target_kind: LoopRun['targetKind'];
    target_id: string | null;
  }>(
    db,
    `SELECT r.status, r.kind, r.thread_id, r.principal, r.reserved_credits, t.created_by, t.target_kind, t.target_id
     FROM ai_runs r JOIN ai_threads t ON t.id = r.thread_id AND t.org_id = r.org_id
     WHERE r.org_id = ? AND r.id = ?`,
    [orgId, runId],
  );
  if (!row) return null;
  return {
    open: row.status === 'queued' || row.status === 'running',
    status: row.status,
    kind: row.kind,
    threadId: row.thread_id,
    userId: row.created_by,
    principal: row.principal,
    reservedCredits: row.reserved_credits,
    targetKind: row.target_kind,
    targetId: row.target_id,
  };
}

/** Phase, a short plain detail and the model's latest interim sentence. Only an open run is written. */
export async function writePhase(
  db: D1Database,
  orgId: string,
  runId: string,
  phase: Phase,
  detail: string | null,
  interim: string | null | undefined,
  now: number,
): Promise<void> {
  const withInterim = interim != null;
  await run(
    db,
    `UPDATE ai_runs SET phase = ?, phase_detail = ?${withInterim ? ', interim_text = ?' : ''}, updated_at = ?
     WHERE org_id = ? AND id = ? AND status IN ${OPEN}`,
    [phase, detail, ...(withInterim ? [interim] : []), now, orgId, runId],
  );
}

export interface MessageRow {
  seq: number;
  role: 'user' | 'assistant' | 'tool';
  content: string;
}

/** Keyed by (run, seq): a replayed step writes the same row once. */
export async function putMessage(
  db: D1Database,
  m: { id: string; orgId: string; runId: string; threadId: string; now: number } & MessageRow,
): Promise<void> {
  await run(
    db,
    `INSERT OR IGNORE INTO ai_run_messages (id, run_id, thread_id, org_id, seq, role, content, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    [m.id, m.runId, m.threadId, m.orgId, m.seq, m.role, m.content, m.now],
  );
}

export async function listMessages(
  db: D1Database,
  orgId: string,
  runId: string,
): Promise<MessageRow[]> {
  return all<MessageRow>(
    db,
    'SELECT seq, role, content FROM ai_run_messages WHERE org_id = ? AND run_id = ? ORDER BY seq',
    [orgId, runId],
  );
}

export interface TurnRow {
  turn: number;
  attempt: number;
  state: 'calling' | 'ok' | 'error' | 'crashed';
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens: number;
  cacheWriteTokens: number;
  costMicros: number;
  stopReason: string | null;
}

export async function listTurns(db: D1Database, orgId: string, runId: string): Promise<TurnRow[]> {
  const rows = await all<{
    turn: number;
    attempt: number;
    state: TurnRow['state'];
    input_tokens: number;
    output_tokens: number;
    cache_read_tokens: number;
    cache_write_tokens: number;
    cost_micros: number;
    stop_reason: string | null;
  }>(
    db,
    `SELECT turn, attempt, state, input_tokens, output_tokens, cache_read_tokens, cache_write_tokens,
       cost_micros, stop_reason FROM ai_run_turns WHERE org_id = ? AND run_id = ? ORDER BY turn, attempt`,
    [orgId, runId],
  );
  return rows.map((r) => ({
    turn: r.turn,
    attempt: r.attempt,
    state: r.state,
    inputTokens: r.input_tokens,
    outputTokens: r.output_tokens,
    cacheReadTokens: r.cache_read_tokens,
    cacheWriteTokens: r.cache_write_tokens,
    costMicros: r.cost_micros,
    stopReason: r.stop_reason,
  }));
}

/** The roles of a membership, for the auth the tools run as. Null when the membership is gone. */
export async function membershipRoles(
  db: D1Database,
  orgId: string,
  membershipId: string,
): Promise<string[] | null> {
  const row = await first<{ roles: string }>(
    db,
    'SELECT roles FROM org_memberships WHERE org_id = ? AND id = ? AND revoked_at IS NULL',
    [orgId, membershipId],
  );
  return row ? (JSON.parse(row.roles) as string[]) : null;
}

export async function orgName(db: D1Database, orgId: string): Promise<string | null> {
  const row = await first<{ name: string }>(db, 'SELECT name FROM orgs WHERE id = ?', [orgId]);
  return row?.name ?? null;
}

export async function keyScopes(
  db: D1Database,
  orgId: string,
  keyId: string,
): Promise<string[] | null> {
  const row = await first<{ scopes: string }>(
    db,
    'SELECT scopes FROM api_keys WHERE org_id = ? AND id = ?',
    [orgId, keyId],
  );
  return row ? (JSON.parse(row.scopes) as string[]) : null;
}
