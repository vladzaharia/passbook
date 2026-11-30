import type { Json } from '../../../shared/contracts/common.ts';
import { all, batch, first, run, stmt } from '../../platform/db.ts';

export type OpState = 'pending' | 'done' | 'dead';
export type OpKind = 'create' | 'update' | 'delete';

export interface OutboundRow {
  connection_id: string;
  org_id: string;
  enabled: number;
  cursor: number;
  known_next: number | null;
  updated_at: number;
}

export interface FeedRow {
  seq: number;
  event_id: string;
  pass_id: string | null;
  type: string;
  data: string;
  at: number;
}

export interface OpRow {
  id: string;
  org_id: string;
  connection_id: string;
  op_key: string;
  event_seq: number;
  pass_id: string | null;
  object: string;
  kind: OpKind;
  external_id: string | null;
  fields: string;
  state: OpState;
  attempts: number;
  next_at: number;
  last_error_code: string | null;
}

export interface NewOp {
  id: string;
  opKey: string;
  eventSeq: number;
  passId: string | null;
  object: string;
  kind: OpKind;
  externalId: string | null;
  fields: Readonly<Record<string, Json>>;
}

export interface LinkInfo {
  object_type: string;
  external_id: string;
  state: 'active' | 'tombstoned';
  role: 'primary' | 'secondary';
}

export const getOutbound = (db: D1Database, connectionId: string) =>
  first<OutboundRow>(db, 'SELECT * FROM connection_outbound WHERE connection_id = ?', [
    connectionId,
  ]);

/** Turning it on starts at the newest event of the org: nothing before it is replayed. */
export async function setOutbound(
  db: D1Database,
  orgId: string,
  connectionId: string,
  enabled: boolean,
  now: number,
): Promise<void> {
  const newest = await first<{ seq: number }>(
    db,
    "SELECT COALESCE(MAX(seq), 0) AS seq FROM event_feed WHERE org_id = ? AND mode = 'live'",
    [orgId],
  );
  await run(
    db,
    `INSERT INTO connection_outbound (connection_id, org_id, enabled, cursor, known_next, updated_at)
     SELECT ?1, ?2, ?3, ?5, NULL, ?4
     WHERE EXISTS (SELECT 1 FROM connections WHERE id = ?1 AND org_id = ?2)
     ON CONFLICT (connection_id) DO UPDATE SET
       cursor = CASE WHEN excluded.enabled = 1 AND connection_outbound.enabled = 0
         THEN excluded.cursor ELSE connection_outbound.cursor END,
       known_next = CASE WHEN excluded.enabled = 1 AND connection_outbound.enabled = 0
         THEN NULL ELSE connection_outbound.known_next END,
       enabled = excluded.enabled, updated_at = excluded.updated_at`,
    [connectionId, orgId, enabled ? 1 : 0, now, enabled ? (newest?.seq ?? 0) : 0],
  );
}

/** Enabled cursors whose connection is still enabled and whose org has newer events, oldest cursor first. */
export const listFeedTargets = (db: D1Database, limit: number) =>
  all<OutboundRow>(
    db,
    `SELECT o.* FROM connection_outbound o
     WHERE o.enabled = 1 AND EXISTS (SELECT 1 FROM connections c WHERE c.id = o.connection_id AND c.enabled = 1)
       AND EXISTS (SELECT 1 FROM event_feed f WHERE f.org_id = o.org_id AND f.mode = 'live' AND f.seq > o.cursor)
     ORDER BY o.cursor LIMIT ?`,
    [limit],
  );

export const readFeed = (db: D1Database, orgId: string, after: number, limit: number) =>
  all<FeedRow>(
    db,
    `SELECT seq, event_id, pass_id, type, data, at FROM event_feed
     WHERE org_id = ? AND mode = 'live' AND seq > ? ORDER BY seq LIMIT ?`,
    [orgId, after, limit],
  );

export async function firstSeqAfter(
  db: D1Database,
  orgId: string,
  after: number,
): Promise<number | null> {
  const row = await first<{ seq: number | null }>(
    db,
    `SELECT MIN(seq) AS seq FROM event_feed WHERE org_id = ? AND mode = 'live' AND seq > ?`,
    [orgId, after],
  );
  return row?.seq ?? null;
}

export async function feedHasSeq(db: D1Database, orgId: string, seq: number): Promise<boolean> {
  const row = await first<{ n: number }>(
    db,
    `SELECT 1 AS n FROM event_feed WHERE org_id = ? AND mode = 'live' AND seq = ?`,
    [orgId, seq],
  );
  return row !== null;
}

/** D1 allows 100 bound values per statement. */
const IDS_PER_QUERY = 90;

/** The link the mapper sees for each pass: its primary link, else its newest. One read per 90 passes. */
export async function linksOfPasses(
  db: D1Database,
  connectionId: string,
  passIds: readonly string[],
): Promise<Map<string, LinkInfo>> {
  const found = new Map<string, LinkInfo>();
  const ids = [...new Set(passIds)];
  for (let i = 0; i < ids.length; i += IDS_PER_QUERY) {
    const chunk = ids.slice(i, i + IDS_PER_QUERY);
    const rows = await all<LinkInfo & { local_id: string }>(
      db,
      `SELECT local_id, object_type, external_id, state, role FROM connection_links
       WHERE connection_id = ? AND local_id IN (${chunk.map(() => '?').join(', ')})
       ORDER BY role = 'primary' DESC, created_at DESC`,
      [connectionId, ...chunk],
    );
    for (const row of rows) if (!found.has(row.local_id)) found.set(row.local_id, row);
  }
  return found;
}

export const linkForObject = (
  db: D1Database,
  connectionId: string,
  passId: string,
  object: string,
) =>
  first<LinkInfo>(
    db,
    `SELECT object_type, external_id, state, role FROM connection_links
     WHERE connection_id = ? AND local_id = ? AND object_type = ?`,
    [connectionId, passId, object],
  );

/** Queues the ops and moves the cursor in one batch; false when another run moved the cursor first. */
export async function commitFeed(
  db: D1Database,
  target: { orgId: string; connectionId: string },
  move: { from: number; to: number; knownNext: number | null },
  ops: readonly NewOp[],
  now: number,
): Promise<boolean> {
  const statements = ops.map((o) =>
    stmt(
      db,
      `INSERT OR IGNORE INTO connection_ops
        (id, org_id, connection_id, op_key, event_seq, pass_id, object, kind, external_id, fields,
         created_at, updated_at)
       SELECT ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?
       WHERE EXISTS (SELECT 1 FROM connection_outbound WHERE connection_id = ? AND cursor = ?)`,
      [
        o.id,
        target.orgId,
        target.connectionId,
        o.opKey,
        o.eventSeq,
        o.passId,
        o.object,
        o.kind,
        o.externalId,
        JSON.stringify(o.fields),
        now,
        now,
        target.connectionId,
        move.from,
      ],
    ),
  );
  statements.push(
    stmt(
      db,
      `UPDATE connection_outbound SET cursor = ?, known_next = ?, updated_at = ?
       WHERE connection_id = ? AND cursor = ?`,
      [move.to, move.knownNext, now, target.connectionId, move.from],
    ),
  );
  const results = await batch(db, statements);
  return (results.at(-1)?.meta.changes ?? 0) === 1;
}

/** Moves past a gap: the cursor lands just before the oldest row still in the feed. */
export async function jumpCursor(
  db: D1Database,
  connectionId: string,
  from: number,
  to: number,
  knownNext: number | null,
  now: number,
): Promise<boolean> {
  const { changes } = await run(
    db,
    `UPDATE connection_outbound SET cursor = ?, known_next = ?, updated_at = ?
     WHERE connection_id = ? AND cursor = ?`,
    [to, knownNext, now, connectionId, from],
  );
  return changes === 1;
}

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
  op: Pick<OpRow, 'id' | 'attempts'>,
  now: number,
  holdMs: number,
): Promise<boolean> {
  const { changes } = await run(
    db,
    `UPDATE connection_ops SET attempts = attempts + 1, next_at = ?, updated_at = ?
     WHERE id = ? AND state = 'pending' AND attempts = ?`,
    [now + holdMs, now, op.id, op.attempts],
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
  op: Pick<OpRow, 'id'>,
  attempt: number,
  to: { state: OpState; nextAt: number; errorCode: string | null },
  now: number,
): Promise<boolean> {
  const { changes } = await run(
    db,
    `UPDATE connection_ops SET state = ?, next_at = ?, last_error_code = ?, updated_at = ?
     WHERE id = ? AND state = 'pending' AND attempts = ?`,
    [to.state, to.nextAt, to.errorCode, now, op.id, attempt],
  );
  return changes === 1;
}

/** The active link of an upstream object, if any. */
export const activeLinkOfObject = (
  db: D1Database,
  connectionId: string,
  object: string,
  externalId: string,
) =>
  first<{ role: 'primary' | 'secondary'; local_id: string }>(
    db,
    `SELECT role, local_id FROM connection_links
     WHERE connection_id = ? AND object_type = ? AND external_id = ? AND state = 'active'`,
    [connectionId, object, externalId],
  );
