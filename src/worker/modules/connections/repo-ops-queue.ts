import { deleteInBatches } from '../../platform/batched.ts';
import { all, run } from '../../platform/db.ts';
import type { OpRow, OpState } from './repo-ops.ts';

/**
 * Next due op of each lane (a lane is one link: object and pass), never past an op of the same lane
 * that is not done. Lowest event first. Only enabled connections count, and at most `perConnection`
 * lanes of one connection, so one connection cannot hold the whole `limit`.
 */
export const laneHeads = (db: D1Database, now: number, limit: number, perConnection: number) =>
  all<OpRow>(
    db,
    `SELECT id, org_id, connection_id, op_key, event_seq, pass_id, object, kind, external_id, fields,
       state, attempts, next_at, last_error_code
     FROM (
       SELECT o.*, ROW_NUMBER() OVER (PARTITION BY o.connection_id ORDER BY o.event_seq, o.id) AS rn
       FROM connection_ops o
       JOIN connection_outbound b ON b.connection_id = o.connection_id AND b.enabled = 1
       JOIN connections c ON c.id = o.connection_id AND c.enabled = 1
         AND (c.breaker_open_until IS NULL OR c.breaker_open_until <= ?1)
       WHERE o.state = 'pending' AND o.next_at <= ?1
         AND NOT EXISTS (SELECT 1 FROM connection_ops p
           WHERE p.connection_id = o.connection_id AND p.object = o.object AND p.pass_id IS o.pass_id
             AND p.event_seq < o.event_seq AND p.state <> 'done')
     ) WHERE rn <= ?2 ORDER BY event_seq, id LIMIT ?3`,
    [now, perConnection, limit],
  );

/**
 * Takes an op before its vendor write: one runner moves `attempts` from the value it read, and the
 * op is not due again until the hold ends. A second runner (an overlapping tick) loses and skips it.
 */
export async function claimOp(
  db: D1Database,
  op: Pick<OpRow, 'id' | 'org_id' | 'attempts'>,
  now: number,
  holdMs: number,
): Promise<boolean> {
  const { changes } = await run(
    db,
    `UPDATE connection_ops SET attempts = attempts + 1, next_at = ?, updated_at = ?
     WHERE id = ? AND org_id = ? AND state = 'pending' AND attempts = ?`,
    [now + holdMs, now, op.id, op.org_id, op.attempts],
  );
  return changes === 1;
}

/** Leaves a connection's due ops alone until `until`, so it cannot hold the tick's row limit. */
export async function deferConnection(
  db: D1Database,
  connectionId: string,
  until: number,
  now: number,
): Promise<void> {
  await run(
    db,
    `UPDATE connection_ops SET next_at = ?, updated_at = ?
     WHERE connection_id = ? AND state = 'pending' AND next_at < ?`,
    [until, now, connectionId, until],
  );
}

/** Settles a claimed op (`attempt` is the value the claim set); false when it moved meanwhile. */
export async function settleOp(
  db: D1Database,
  op: Pick<OpRow, 'id' | 'org_id'>,
  attempt: number,
  to: { state: OpState; nextAt: number; errorCode: string | null },
  now: number,
): Promise<boolean> {
  const { changes } = await run(
    db,
    `UPDATE connection_ops SET state = ?, next_at = ?, last_error_code = ?, updated_at = ?
     WHERE id = ? AND org_id = ? AND state = 'pending' AND attempts = ?`,
    [to.state, to.nextAt, to.errorCode, now, op.id, op.org_id, attempt],
  );
  return changes === 1;
}

/** Op code of a write the vendor took but the op row never recorded as done. */
export const SETTLE_FAILED = 'SETTLE_FAILED';

/**
 * Leaves the op pending but marked: the vendor has its write, so the next claim must not send it
 * again. A narrower write than the failed settle, so it can land when that one could not.
 */
export const markSettleFailed = (
  db: D1Database,
  op: Pick<OpRow, 'id' | 'org_id'>,
  attempt: number,
  now: number,
) =>
  run(
    db,
    `UPDATE connection_ops SET last_error_code = ?, updated_at = ?
     WHERE id = ? AND org_id = ? AND state = 'pending' AND attempts = ?`,
    [SETTLE_FAILED, now, op.id, op.org_id, attempt],
  );

/** Finished ops (done or dead) are history after a while; their fields go with them. */
export const deleteOldOps = (db: D1Database, before: number): Promise<number> =>
  deleteInBatches(db, 'connection_ops', "state <> 'pending' AND updated_at < ?", [before]);
