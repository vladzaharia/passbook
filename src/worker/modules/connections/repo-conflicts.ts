import type { Json } from '../../../shared/contracts/common.ts';
import type { ConflictDto } from '../../../shared/contracts/connections-conflicts.ts';
import { all, batch, first, run, type SqlValue, stmt } from '../../platform/db.ts';
import type { PlannedConflict } from './conflicts-rules.ts';

export interface ConflictRow {
  id: string;
  org_id: string;
  connection_id: string;
  pass_id: string;
  object: string;
  field: string;
  platform_value: string | null;
  external_value: string | null;
  winner: 'platform' | 'external';
  rule: 'master' | 'lock';
  state: 'open' | 'resolved';
  kept: 'platform' | 'external' | null;
  created_at: number;
  resolved_at: number | null;
}

const parse = (v: string | null): Json => (v === null ? null : (JSON.parse(v) as Json));

export const conflictDto = (r: ConflictRow): ConflictDto => ({
  id: r.id,
  connectionId: r.connection_id,
  passId: r.pass_id,
  objectType: r.object,
  field: r.field,
  platformValue: parse(r.platform_value),
  externalValue: parse(r.external_value),
  winner: r.winner,
  rule: r.rule,
  state: r.state,
  kept: r.kept,
  createdAt: r.created_at,
  resolvedAt: r.resolved_at,
});

/** The active primary link behind an upstream ref: its object and the digest of our last push. */
export const inboundLink = (db: D1Database, orgId: string, connectionId: string, ref: string) =>
  first<{ object_type: string; last_pushed_hash: string | null }>(
    db,
    `SELECT object_type, last_pushed_hash FROM connection_links
     WHERE org_id = ? AND connection_id = ? AND external_id = ? AND role = 'primary' AND state = 'active'`,
    [orgId, connectionId, ref],
  );

export async function lockedFields(
  db: D1Database,
  orgId: string,
  connectionId: string,
  passId: string,
): Promise<Set<string>> {
  const rows = await all<{ field: string }>(
    db,
    'SELECT field FROM connection_field_locks WHERE org_id = ? AND connection_id = ? AND pass_id = ?',
    [orgId, connectionId, passId],
  );
  return new Set(rows.map((r) => r.field));
}

/** One open row per field: a later detection refreshes the values and raises no second event. */
export async function recordConflicts(
  db: D1Database,
  target: { orgId: string; connectionId: string; passId: string; object: string },
  conflicts: readonly PlannedConflict[],
  ids: () => string,
  now: number,
): Promise<void> {
  await batch(
    db,
    conflicts.map((c) =>
      stmt(
        db,
        `INSERT INTO connection_conflicts
          (id, org_id, connection_id, pass_id, object, field, platform_value, external_value,
           winner, rule, created_at, updated_at)
         SELECT ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?
         WHERE EXISTS (SELECT 1 FROM connections WHERE id = ? AND org_id = ?)
         ON CONFLICT (connection_id, pass_id, field) WHERE state = 'open' DO UPDATE SET
           platform_value = excluded.platform_value, external_value = excluded.external_value,
           winner = excluded.winner, rule = excluded.rule, updated_at = excluded.updated_at`,
        [
          ids(),
          target.orgId,
          target.connectionId,
          target.passId,
          target.object,
          c.field,
          JSON.stringify(c.platformValue),
          JSON.stringify(c.externalValue),
          c.winner,
          c.rule,
          now,
          now,
          target.connectionId,
          target.orgId,
        ],
      ),
    ),
  );
}

export function listConflicts(
  db: D1Database,
  orgId: string,
  connectionId: string,
  filter: { state?: 'open' | 'resolved' | undefined; after?: string | undefined },
  limit: number,
) {
  const where = ['org_id = ?', 'connection_id = ?'];
  const params: SqlValue[] = [orgId, connectionId];
  if (filter.state) {
    where.push('state = ?');
    params.push(filter.state);
  }
  if (filter.after !== undefined) {
    where.push('id > ?');
    params.push(filter.after);
  }
  return all<ConflictRow>(
    db,
    `SELECT * FROM connection_conflicts WHERE ${where.join(' AND ')} ORDER BY id LIMIT ?`,
    [...params, limit],
  );
}

export const getConflict = (db: D1Database, orgId: string, connectionId: string, id: string) =>
  first<ConflictRow>(
    db,
    'SELECT * FROM connection_conflicts WHERE id = ? AND org_id = ? AND connection_id = ?',
    [id, orgId, connectionId],
  );

/** Closes an open conflict and settles the platform-side lock with it, in one batch. False when it was not open. */
export async function resolveConflict(
  db: D1Database,
  row: ConflictRow,
  keep: 'platform' | 'external',
  now: number,
): Promise<boolean> {
  const results = await batch(db, [
    stmt(
      db,
      `UPDATE connection_conflicts SET state = 'resolved', kept = ?, resolved_at = ?, updated_at = ?
       WHERE id = ? AND org_id = ? AND connection_id = ? AND state = 'open'`,
      [keep, now, now, row.id, row.org_id, row.connection_id],
    ),
    keep === 'platform'
      ? stmt(
          db,
          `INSERT OR IGNORE INTO connection_field_locks (org_id, connection_id, pass_id, field, created_at)
           SELECT ?, ?, ?, ?, ? WHERE EXISTS
             (SELECT 1 FROM connection_conflicts WHERE id = ? AND org_id = ? AND state = 'resolved' AND kept = 'platform')`,
          [row.org_id, row.connection_id, row.pass_id, row.field, now, row.id, row.org_id],
        )
      : stmt(
          db,
          `DELETE FROM connection_field_locks
           WHERE org_id = ? AND connection_id = ? AND pass_id = ? AND field = ?
             AND EXISTS (SELECT 1 FROM connection_conflicts WHERE id = ? AND org_id = ? AND state = 'resolved' AND kept = 'external')`,
          [row.org_id, row.connection_id, row.pass_id, row.field, row.id, row.org_id],
        ),
  ]);
  return (results[0]?.meta.changes ?? 0) === 1;
}

export const addLock = (
  db: D1Database,
  l: { orgId: string; connectionId: string; passId: string; field: string },
  now: number,
) =>
  run(
    db,
    `INSERT OR IGNORE INTO connection_field_locks (org_id, connection_id, pass_id, field, created_at)
     SELECT ?, ?, ?, ?, ? WHERE EXISTS (SELECT 1 FROM connections WHERE id = ? AND org_id = ?)`,
    [l.orgId, l.connectionId, l.passId, l.field, now, l.connectionId, l.orgId],
  );
