import { deleteInBatches } from '../../platform/batched.ts';
import { all, first, run, type SqlValue } from '../../platform/db.ts';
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
 * The op after one just finished in its lane, when it is due: an indexed read of the lane, so the
 * tick's later rounds follow lanes without scanning every due op again.
 */
export const laneNext = (db: D1Database, op: OpRow, now: number) =>
  first<OpRow>(
    db,
    `SELECT o.id, o.org_id, o.connection_id, o.op_key, o.event_seq, o.pass_id, o.object, o.kind,
       o.external_id, o.fields, o.state, o.attempts, o.next_at, o.last_error_code
     FROM connection_ops o
     JOIN connection_outbound b ON b.connection_id = o.connection_id AND b.enabled = 1
     JOIN connections c ON c.id = o.connection_id AND c.enabled = 1
       AND (c.breaker_open_until IS NULL OR c.breaker_open_until <= ?5)
     WHERE o.connection_id = ?1 AND o.object = ?2 AND o.pass_id IS ?3 AND o.event_seq > ?4
       AND o.state = 'pending' AND o.next_at <= ?5
       AND NOT EXISTS (SELECT 1 FROM connection_ops p
         WHERE p.connection_id = o.connection_id AND p.object = o.object AND p.pass_id IS o.pass_id
           AND p.event_seq < o.event_seq AND p.state <> 'done')
     ORDER BY o.event_seq LIMIT 1`,
    [op.connection_id, op.object, op.pass_id, op.event_seq, now],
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
  orgId: string,
  connectionId: string,
  until: number,
  now: number,
): Promise<void> {
  await run(
    db,
    `UPDATE connection_ops SET next_at = ?, updated_at = ?
     WHERE org_id = ? AND connection_id = ? AND state = 'pending' AND next_at < ?`,
    [until, now, orgId, connectionId, until],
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

/**
 * Gives a claim back: the op is pending again with the attempt the claim took returned, due at
 * `to.nextAt`. For an op that was not sent (over budget, connection stopped); false when it moved.
 */
export async function releaseOp(
  db: D1Database,
  op: Pick<OpRow, 'id' | 'org_id'>,
  attempt: number,
  to: { nextAt: number; errorCode: string | null },
  now: number,
): Promise<boolean> {
  const { changes } = await run(
    db,
    `UPDATE connection_ops SET attempts = attempts - 1, next_at = ?, last_error_code = ?, updated_at = ?
     WHERE id = ? AND org_id = ? AND state = 'pending' AND attempts = ?`,
    [to.nextAt, to.errorCode, now, op.id, op.org_id, attempt],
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

/**
 * Finished ops (done or dead) are history after a while; their fields go with them. A dead op stays
 * while a pending op follows it in its lane: it is what holds that backlog, so it is never dropped
 * out from under it.
 */
export const deleteOldOps = (db: D1Database, before: number): Promise<number> =>
  deleteInBatches(
    db,
    'connection_ops',
    `state <> 'pending' AND updated_at < ?
     AND NOT (state = 'dead' AND EXISTS (SELECT 1 FROM connection_ops p
       WHERE p.connection_id = connection_ops.connection_id AND p.object = connection_ops.object
         AND p.pass_id IS connection_ops.pass_id AND p.event_seq > connection_ops.event_seq
         AND p.state = 'pending'))`,
    [before],
  );

export type OpListRow = OpRow & { created_at: number; updated_at: number };

/** Ops of one connection by event order; `after` is the `event_seq:id` of the last row seen. Never crosses the org. */
export function listOps(
  db: D1Database,
  orgId: string,
  connectionId: string,
  filter: { state?: OpState | undefined; after?: { seq: number; id: string } | undefined },
  limit: number,
): Promise<OpListRow[]> {
  const where = ['org_id = ?', 'connection_id = ?'];
  const params: SqlValue[] = [orgId, connectionId];
  if (filter.state) {
    where.push('state = ?');
    params.push(filter.state);
  }
  if (filter.after) {
    where.push('(event_seq, id) > (?, ?)');
    params.push(filter.after.seq, filter.after.id);
  }
  return all<OpListRow>(
    db,
    `SELECT * FROM connection_ops WHERE ${where.join(' AND ')} ORDER BY event_seq, id LIMIT ?`,
    [...params, limit],
  );
}

export const getOp = (db: D1Database, orgId: string, connectionId: string, opId: string) =>
  first<OpListRow>(
    db,
    'SELECT * FROM connection_ops WHERE id = ? AND org_id = ? AND connection_id = ?',
    [opId, orgId, connectionId],
  );

/**
 * A dead op re-enters its lane as pending with a fresh attempt count, due now. The state guard makes
 * a replay change nothing, so the lane holds the op once; false when it was not dead.
 */
export async function reviveOp(
  db: D1Database,
  orgId: string,
  connectionId: string,
  opId: string,
  now: number,
): Promise<boolean> {
  const { changes } = await run(
    db,
    `UPDATE connection_ops SET state = 'pending', attempts = 0, next_at = ?, updated_at = ?
     WHERE id = ? AND org_id = ? AND connection_id = ? AND state = 'dead'`,
    [now, now, opId, orgId, connectionId],
  );
  return changes === 1;
}

/** Pending and dead ops of a connection, for the outbound totals. */
export async function opTotals(db: D1Database, orgId: string, connectionId: string) {
  const rows = await all<{ state: OpState; n: number }>(
    db,
    `SELECT state, COUNT(*) AS n FROM connection_ops
     WHERE org_id = ? AND connection_id = ? AND state IN ('pending', 'dead') GROUP BY state`,
    [orgId, connectionId],
  );
  const n = (s: OpState) => rows.find((r) => r.state === s)?.n ?? 0;
  return { pending: n('pending'), dead: n('dead') };
}
