import { batch, run, stmt } from '../../platform/db.ts';
import { MICROS_PER_CREDIT } from './refund.ts';
import { getRun, OPEN, type RunOutcome, type RunRow } from './repo-runs.ts';

export interface TurnUsage {
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens: number;
  cacheWriteTokens: number;
}

/** A call is recorded as `calling` before it is made, so a crash leaves a row to settle. */
export async function insertTurn(
  db: D1Database,
  orgId: string,
  runId: string,
  turn: number,
  attempt: number,
  now: number,
): Promise<void> {
  await run(
    db,
    `INSERT INTO ai_run_turns (run_id, org_id, turn, attempt, state, started_at)
     VALUES (?, ?, ?, ?, 'calling', ?)`,
    [runId, orgId, turn, attempt, now],
  );
}

/** Records the call's usage and cost. False when the turn is not `calling` (a replayed step). */
export async function finishTurn(
  db: D1Database,
  orgId: string,
  runId: string,
  turn: number,
  attempt: number,
  done: TurnUsage & {
    state: 'ok' | 'error';
    model: string | null;
    costMicros: number;
    stopReason: string | null;
    now: number;
  },
): Promise<boolean> {
  const { changes } = await run(
    db,
    `UPDATE ai_run_turns SET state = ?, model = ?, input_tokens = ?, output_tokens = ?,
       cache_read_tokens = ?, cache_write_tokens = ?, cost_micros = ?, stop_reason = ?, ended_at = ?
     WHERE org_id = ? AND run_id = ? AND turn = ? AND attempt = ? AND state = 'calling'`,
    [
      done.state,
      done.model,
      done.inputTokens,
      done.outputTokens,
      done.cacheReadTokens,
      done.cacheWriteTokens,
      done.costMicros,
      done.stopReason,
      done.now,
      orgId,
      runId,
      turn,
      attempt,
    ],
  );
  return changes === 1;
}

const SUM = (col: string, states = ''): string =>
  `(SELECT COALESCE(SUM(t.${col}), 0) FROM ai_run_turns t WHERE t.run_id = ai_runs.id${states})`;

/**
 * Closes an open run in one batch. Turns still `calling` become `crashed` and hold the worst case of the
 * call as their cost: unknown usage is charged to the platform budget, never to the org. The org charge is
 * the ceil of the known turns' cost when `charge` is set, never more than the run reserved. Returns the closed row, or null when the run was
 * not open (a replayed settle changes nothing).
 */
export async function closeRun(
  db: D1Database,
  orgId: string,
  runId: string,
  close: {
    outcome: RunOutcome;
    stopReason: string | null;
    charge: boolean;
    worstCaseMicros: number;
    now: number;
  },
): Promise<RunRow | null> {
  const crash = stmt(
    db,
    `UPDATE ai_run_turns SET state = 'crashed', cost_micros = ?, ended_at = ?
     WHERE org_id = ? AND run_id = ? AND state = 'calling'
       AND EXISTS (SELECT 1 FROM ai_runs r WHERE r.id = ? AND r.org_id = ? AND r.status IN ${OPEN})`,
    [close.worstCaseMicros, close.now, orgId, runId, runId, orgId],
  );
  const known = " AND t.state IN ('ok', 'error')";
  const charged = close.charge
    ? `MIN(reserved_credits, (${SUM('cost_micros', known)} + ${MICROS_PER_CREDIT - 1}) / ${MICROS_PER_CREDIT})`
    : '0';
  const update = stmt(
    db,
    `UPDATE ai_runs SET status = ?, outcome = ?, stop_reason = ?, ended_at = ?, updated_at = ?,
       credits_charged = ${charged},
       cost_micros = ${SUM('cost_micros')},
       input_tokens = ${SUM('input_tokens')}, output_tokens = ${SUM('output_tokens')},
       cache_read_tokens = ${SUM('cache_read_tokens')}, cache_write_tokens = ${SUM('cache_write_tokens')},
       turns = (SELECT COUNT(*) FROM ai_run_turns t WHERE t.run_id = ai_runs.id)
     WHERE org_id = ? AND id = ? AND status IN ${OPEN}`,
    [close.outcome, close.outcome, close.stopReason, close.now, close.now, orgId, runId],
  );
  const [, closed] = await batch(db, [crash, update]);
  return closed?.meta.changes === 1 ? getRun(db, orgId, runId) : null;
}
