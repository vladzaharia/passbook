import type { Json } from '../../../shared/contracts/common.ts';
import { all, batch, first, run, stmt } from '../../platform/db.ts';

export type OpState = 'pending' | 'done' | 'dead';
export type OpKind = 'create' | 'update' | 'delete';

export interface OutboundRow {
  connection_id: string;
  org_id: string;
  enabled: number;
  delete_on_void: number;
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

export const getOutbound = (db: D1Database, orgId: string, connectionId: string) =>
  first<OutboundRow>(
    db,
    'SELECT * FROM connection_outbound WHERE connection_id = ? AND org_id = ?',
    [connectionId, orgId],
  );

/** The org's newest live event: a connection turned on starts here, so nothing before it is replayed. */
export async function newestSeq(db: D1Database, orgId: string): Promise<number> {
  const newest = await first<{ seq: number }>(
    db,
    "SELECT COALESCE(MAX(seq), 0) AS seq FROM event_feed WHERE org_id = ? AND mode = 'live'",
    [orgId],
  );
  return newest?.seq ?? 0;
}

/**
 * Turning it on starts at the newest event of the org: nothing before it is replayed. `deleteOnVoid`
 * left out keeps the stored rule (off on a first write).
 */
export async function setOutbound(
  db: D1Database,
  orgId: string,
  connectionId: string,
  enabled: boolean,
  now: number,
  deleteOnVoid?: boolean,
): Promise<void> {
  const seq = await newestSeq(db, orgId);
  await run(
    db,
    `INSERT INTO connection_outbound (connection_id, org_id, enabled, cursor, known_next, updated_at, delete_on_void)
     SELECT ?1, ?2, ?3, ?5, NULL, ?4, COALESCE(?6, 0)
     WHERE EXISTS (SELECT 1 FROM connections WHERE id = ?1 AND org_id = ?2)
     ON CONFLICT (connection_id) DO UPDATE SET
       delete_on_void = COALESCE(?6, connection_outbound.delete_on_void),
       cursor = CASE WHEN excluded.enabled = 1 AND connection_outbound.enabled = 0
         THEN excluded.cursor ELSE connection_outbound.cursor END,
       known_next = CASE WHEN excluded.enabled = 1 AND connection_outbound.enabled = 0
         THEN NULL ELSE connection_outbound.known_next END,
       enabled = excluded.enabled, updated_at = excluded.updated_at`,
    [
      connectionId,
      orgId,
      enabled ? 1 : 0,
      now,
      enabled ? seq : 0,
      deleteOnVoid === undefined ? null : deleteOnVoid ? 1 : 0,
    ],
  );
}

/**
 * Enabled cursors whose connection is still enabled and whose org has newer events, least recently
 * served first: a target that cannot move (it is touched all the same) cannot hold the limit.
 */
export const listFeedTargets = (db: D1Database, limit: number) =>
  all<OutboundRow>(
    db,
    `SELECT o.* FROM connection_outbound o
     WHERE o.enabled = 1 AND EXISTS (SELECT 1 FROM connections c WHERE c.id = o.connection_id AND c.enabled = 1)
       AND EXISTS (SELECT 1 FROM event_feed f WHERE f.org_id = o.org_id AND f.mode = 'live' AND f.seq > o.cursor)
     ORDER BY o.updated_at, o.connection_id LIMIT ?`,
    [limit],
  );

/** Sends a target to the back of the line after a run that did not move its cursor. */
export const touchOutbound = (db: D1Database, orgId: string, connectionId: string, now: number) =>
  run(db, 'UPDATE connection_outbound SET updated_at = ? WHERE connection_id = ? AND org_id = ?', [
    now,
    connectionId,
    orgId,
  ]);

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
  orgId: string,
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
       WHERE org_id = ? AND connection_id = ? AND local_id IN (${chunk.map(() => '?').join(', ')})
       ORDER BY role = 'primary' DESC, created_at DESC`,
      [orgId, connectionId, ...chunk],
    );
    for (const row of rows) if (!found.has(row.local_id)) found.set(row.local_id, row);
  }
  return found;
}

export const linkForObject = (
  db: D1Database,
  orgId: string,
  connectionId: string,
  passId: string,
  object: string,
) =>
  first<LinkInfo>(
    db,
    `SELECT object_type, external_id, state, role FROM connection_links
     WHERE org_id = ? AND connection_id = ? AND local_id = ? AND object_type = ?`,
    [orgId, connectionId, passId, object],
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
       WHERE EXISTS (SELECT 1 FROM connection_outbound WHERE connection_id = ? AND org_id = ? AND cursor = ?)`,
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
        target.orgId,
        move.from,
      ],
    ),
  );
  statements.push(
    stmt(
      db,
      `UPDATE connection_outbound SET cursor = ?, known_next = ?, updated_at = ?
       WHERE connection_id = ? AND org_id = ? AND cursor = ?`,
      [move.to, move.knownNext, now, target.connectionId, target.orgId, move.from],
    ),
  );
  const results = await batch(db, statements);
  return (results.at(-1)?.meta.changes ?? 0) === 1;
}

/** Moves past a gap: the cursor lands just before the oldest row still in the feed. */
export async function jumpCursor(
  db: D1Database,
  orgId: string,
  connectionId: string,
  from: number,
  to: number,
  knownNext: number | null,
  now: number,
): Promise<boolean> {
  const { changes } = await run(
    db,
    `UPDATE connection_outbound SET cursor = ?, known_next = ?, updated_at = ?
     WHERE connection_id = ? AND org_id = ? AND cursor = ?`,
    [to, knownNext, now, connectionId, orgId, from],
  );
  return changes === 1;
}

/** The active primary link behind an upstream ref, if any. */
export const activePrimaryLink = (
  db: D1Database,
  orgId: string,
  connectionId: string,
  externalId: string,
) =>
  first<{ object_type: string; local_id: string }>(
    db,
    `SELECT object_type, local_id FROM connection_links
     WHERE org_id = ? AND connection_id = ? AND external_id = ? AND role = 'primary' AND state = 'active'`,
    [orgId, connectionId, externalId],
  );
