import { all, run } from '../../platform/db.ts';
import type { WalletMode, WalletProvider } from './instance-types.ts';
import { breakerOpenSql } from './repo-rate-breaker.ts';

export interface StrandedRevoke {
  instanceId: string;
  orgId: string;
  mode: WalletMode;
  provider: WalletProvider;
  /** The lifecycle generation of the failed revoke; the retry schedule belongs to it. */
  generation: number;
  /** Re-requests already made for this generation. */
  attempts: number;
}

/** The first re-request waits this long after the revoke failed. */
export const FIRST_REVOKE_RETRY_MS = 3_600_000;

/**
 * Revoking instances whose current revoke ended `failed` and whose next re-request is due, earliest due first.
 * A schedule of an older lifecycle generation does not apply: that revoke cycle starts again.
 */
export function listStrandedRevokes(
  db: D1Database,
  now: number,
  limit: number,
): Promise<StrandedRevoke[]> {
  return all(
    db,
    `SELECT instanceId, orgId, mode, provider, generation, attempts FROM (
      SELECT i.id AS instanceId, i.org_id AS orgId, i.mode AS mode, i.provider AS provider,
        op.lifecycle_generation AS generation, COALESCE(r.attempts, 0) AS attempts,
        COALESCE(r.next_at, op.last_result_at + ${FIRST_REVOKE_RETRY_MS}) AS dueAt
      FROM wallet_provider_instances i
      JOIN wallet_provider_instance_operations op ON op.id = i.desired_operation_id
        AND op.instance_id = i.id
      LEFT JOIN wallet_revoke_retries r ON r.instance_id = i.id
        AND r.lifecycle_generation = op.lifecycle_generation
      WHERE i.lifecycle = 'revoking' AND op.kind = 'revoke' AND op.state = 'failed'
        AND op.last_result_at IS NOT NULL AND r.stopped_at IS NULL
        AND NOT ${breakerOpenSql('i.id')})
    WHERE dueAt <= ?
    ORDER BY dueAt, instanceId LIMIT ?`,
    [now, now, limit],
  );
}

/**
 * Takes re-request number `attempt` and moves the next one to `nextAt`, before anything is sent. Only one caller
 * wins a number, so overlapping sweeps never send the same round twice.
 */
export async function claimRevokeRetry(
  db: D1Database,
  p: { instanceId: string; generation: number; attempt: number; nextAt: number },
): Promise<boolean> {
  const { changes } = await run(
    db,
    `INSERT INTO wallet_revoke_retries (instance_id, lifecycle_generation, attempts, next_at)
    VALUES (?, ?, ?, ?)
    ON CONFLICT (instance_id) DO UPDATE SET lifecycle_generation = excluded.lifecycle_generation,
      attempts = excluded.attempts, next_at = excluded.next_at, stopped_at = NULL
    WHERE CASE WHEN wallet_revoke_retries.lifecycle_generation = excluded.lifecycle_generation
      THEN wallet_revoke_retries.attempts = excluded.attempts - 1
        AND wallet_revoke_retries.stopped_at IS NULL
      ELSE excluded.attempts = 1 END`,
    [p.instanceId, p.generation, p.attempt, p.nextAt],
  );
  return changes === 1;
}

/** Stops the schedule once; true only for the caller that stopped it. */
export async function stopRevokeRetry(
  db: D1Database,
  p: { instanceId: string; generation: number; attempts: number; now: number },
): Promise<boolean> {
  const { changes } = await run(
    db,
    `UPDATE wallet_revoke_retries SET stopped_at = ?
    WHERE instance_id = ? AND lifecycle_generation = ? AND attempts = ? AND stopped_at IS NULL`,
    [p.now, p.instanceId, p.generation, p.attempts],
  );
  return changes === 1;
}
