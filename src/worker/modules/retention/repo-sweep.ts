import { all, stmt } from '../../platform/db.ts';

export type SweepClass = 'scans' | 'events' | 'delivery' | 'photos';
/** What a pass deletes from: a class's own table, or a table that ages with it. */
export type SweepTable =
  | SweepClass
  | 'scan_offline'
  | 'pass_notes'
  | 'scan_help'
  | 'scan_gates'
  | 'scan_presence';

/** Days of failed and partial mail kept for support, whatever the class value. */
export const FAILED_MAIL_DAYS = 90;
export const CHUNK = 1000;

export interface Cutoffs {
  /** Rows older than this go (live scans, live events, sent and cancelled mail). */
  cutoff: number;
  /** Failed and partial mail only. */
  failedCutoff: number;
}

export type Scope =
  | { kind: 'platform'; exclude: readonly string[] }
  /** `window` limits an org pass to rows created in it (retention epochs). */
  | { kind: 'org'; orgId: string; window?: { from: number; to: number | null } };

/** `pass_events` kinds the usage gauge counts from (AD10); a recount reads them until the period after them closes. */
export const METERED_EVENT_KINDS = [
  'device.registered',
  'device.unregistered',
  'device.fetched',
  'wallet.saved',
  'pass.printed',
  'scan.checked_in',
  'scan.redeemed',
  'scan.checked_out',
  'scan.adjusted',
] as const;

/** True for a row whose usage period has not closed its recount window (the period after it is still open). */
const recountOpen = (org: string, at: string) =>
  `EXISTS (SELECT 1 FROM usage_periods up WHERE up.org_id = ${org} AND up.start_ms <= ${at}
     AND up.end_ms > ${at} AND up.recount_closed_at IS NULL)`;

/** True for a row scoped to an event that closed before the cutoff (the next `?`). */
const endedEvent = (table: string) =>
  `EXISTS (SELECT 1 FROM scan_events ev WHERE ev.id = substr(${table}.scope, 7)
     AND ev.org_id = ${table}.org_id AND ev.closes_at < ?)`;

const COND: Record<
  SweepTable,
  {
    table: string;
    sql: string;
    params: (c: Cutoffs) => number[];
    idExpr?: string;
    /** Key columns of a composite key; the id is then a JSON array of them. */
    cols?: string[];
  }
> = {
  scans: { table: 'scans', sql: "scans.mode = 'live' AND scans.at < ?", params: (c) => [c.cutoff] },
  scan_offline: {
    table: 'scan_offline_reads',
    sql: "scan_offline_reads.mode = 'live' AND scan_offline_reads.synced_at < ?",
    params: (c) => [c.cutoff],
  },
  // Staff notes age with the scans window; they also go with their pass (the cascade).
  pass_notes: {
    table: 'pass_notes',
    sql: "pass_notes.mode = 'live' AND pass_notes.created_at < ?",
    params: (c) => [c.cutoff],
  },
  // Answered help requests age with the scans window; one still open or claimed is never swept.
  scan_help: {
    table: 'scan_help_requests',
    sql: "scan_help_requests.mode = 'live' AND scan_help_requests.state NOT IN ('open', 'claimed') AND scan_help_requests.raised_at < ?",
    params: (c) => [c.cutoff],
  },
  // Only gates that cannot gate again age out: a day's gate once its day is past the cutoff, an event's gate once
  // the event ended before it. '' and 'access' gates hold once-only and visit-count state and are never swept.
  scan_gates: {
    table: 'scan_gates',
    idExpr: 'json_array(scan_gates.pass_id, scan_gates.action_id, scan_gates.scope)',
    cols: ['pass_id', 'action_id', 'scope'],
    sql: `scan_gates.mode = 'live' AND scan_gates.last_at < ?
      AND (substr(scan_gates.scope, 1, 4) = 'day:'
        OR (substr(scan_gates.scope, 1, 6) = 'event:' AND ${endedEvent('scan_gates')}))`,
    params: (c) => [c.cutoff, c.cutoff],
  },
  // Presence only of an event that ended before the cutoff: a running event reads it for capacity and re-entry.
  scan_presence: {
    table: 'scan_presence',
    idExpr: 'json_array(scan_presence.pass_id, scan_presence.scope)',
    cols: ['pass_id', 'scope'],
    sql: `scan_presence.mode = 'live' AND scan_presence.last_entry_at < ?
      AND substr(scan_presence.scope, 1, 6) = 'event:' AND ${endedEvent('scan_presence')}`,
    params: (c) => [c.cutoff, c.cutoff],
  },
  events: {
    table: 'pass_events',
    sql: `pass_events.mode = 'live' AND pass_events.at < ?
      AND NOT (pass_events.kind IN (${METERED_EVENT_KINDS.map((k) => `'${k}'`).join(', ')})
        AND ${recountOpen('pass_events.org_id', 'pass_events.at')})`,
    params: (c) => [c.cutoff],
  },
  delivery: {
    table: 'outbox',
    sql: `((outbox.state IN ('sent', 'cancelled') AND outbox.finished_at < ?)
      OR (outbox.state IN ('failed', 'partial') AND outbox.finished_at < ?))
      AND NOT (outbox.kind = 'email' AND outbox.state = 'sent'
        AND ${recountOpen('outbox.org_id', 'COALESCE(outbox.finished_at, outbox.created_at)')})`,
    params: (c) => [c.cutoff, c.failedCutoff],
  },
  // A photo of a voided, removed or expired pass, once the photo and the pass have both been untouched since the cutoff.
  photos: {
    table: 'member_photos',
    idExpr: 'member_photos.pass_id',
    sql: `member_photos.updated_at < ? AND EXISTS (SELECT 1 FROM passes p
      WHERE p.id = member_photos.pass_id AND p.org_id = member_photos.org_id AND p.modified_at < ?
        AND (p.status = 'voided' OR p.removed_at IS NOT NULL
          OR (SELECT CAST(strftime('%s', json_extract(v.pass_json, '$.expirationDate')) AS INTEGER) * 1000
                FROM pass_versions v WHERE v.pass_id = p.id AND json_valid(v.pass_json)
                ORDER BY v.version DESC LIMIT 1) < ?))
      AND NOT EXISTS (SELECT 1 FROM pass_credential_transfers t
        WHERE t.pass_id = member_photos.pass_id AND t.state = 'pending')`,
    params: (c) => [c.cutoff, c.cutoff, c.cutoff],
  },
};

const idExpr = (cls: SweepTable) => COND[cls].idExpr ?? `${COND[cls].table}.id`;

/** An org-wide hold, or a hold on this row's pass, keeps the row. */
const heldSql = (table: string) =>
  `EXISTS (SELECT 1 FROM retention_holds h WHERE h.released_at IS NULL AND h.org_id = ${table}.org_id
     AND (h.pass_id IS NULL OR h.pass_id = ${table}.pass_id))`;

/** The column a row's creation time is read from, per table that ages with the scans window. */
const CREATED_COL: Partial<Record<string, string>> = {
  scans: 'at',
  scan_offline_reads: 'synced_at',
  pass_notes: 'created_at',
  scan_gates: 'last_at',
  scan_presence: 'last_entry_at',
  roll_calls: 'ended_at',
};

function scopeSql(table: string, scope: Scope): { sql: string; params: (string | number)[] } {
  if (scope.kind === 'org' && scope.window) {
    const col = CREATED_COL[table];
    if (col === undefined) throw new Error(`${table} has no creation time for an epoch window`);
    const { from, to } = scope.window;
    return {
      sql: `${table}.org_id = ? AND ${table}.${col} >= ?${to === null ? '' : ` AND ${table}.${col} < ?`}`,
      params: [scope.orgId, from, ...(to === null ? [] : [to])],
    };
  }
  return scope.kind === 'org'
    ? { sql: `${table}.org_id = ?`, params: [scope.orgId] }
    : {
        sql: `${table}.org_id NOT IN (SELECT value FROM json_each(?))`,
        params: [JSON.stringify(scope.exclude)],
      };
}

/** The class condition, the scope and "no hold": what a row must satisfy to be deleted, at select and at delete. */
function eligible(cls: SweepTable, scope: Scope, cutoffs: Cutoffs) {
  const { table, sql, params } = COND[cls];
  const sc = scopeSql(table, scope);
  return {
    table,
    sql: `${sql} AND ${sc.sql} AND NOT ${heldSql(table)}`,
    params: [...params(cutoffs), ...sc.params],
  };
}

/** The next row ids past the cutoff in the scope, never a held row. */
export async function selectChunk(
  db: D1Database,
  cls: SweepTable,
  scope: Scope,
  cutoffs: Cutoffs,
): Promise<string[]> {
  const e = eligible(cls, scope, cutoffs);
  const rows = await all<{ id: string }>(
    db,
    `SELECT ${idExpr(cls)} AS id FROM ${e.table} WHERE ${e.sql} LIMIT ${CHUNK}`,
    e.params,
  );
  return rows.map((r) => r.id);
}

const IN_IDS = (cls: SweepTable) => {
  const { table, cols } = COND[cls];
  if (!cols) return `(${idExpr(cls)}) IN (SELECT value FROM json_each(?))`;
  const parts = cols.map((_, i) => `json_extract(value, '$[${i}]')`).join(', ');
  return `(${cols.map((c) => `${table}.${c}`).join(', ')}) IN (SELECT ${parts} FROM json_each(?))`;
};

/**
 * A condition for the receipt insert: it lands only while exactly `ids.length` of the chosen rows are still
 * eligible, so the receipt's count is what the delete in the same batch removes.
 */
export function receiptGate(
  cls: SweepTable,
  scope: Scope,
  cutoffs: Cutoffs,
  ids: readonly string[],
): { sql: string; params: (string | number)[] } {
  const e = eligible(cls, scope, cutoffs);
  return {
    sql: `(SELECT count(*) FROM ${e.table} WHERE ${IN_IDS(cls)} AND ${e.sql}) = ?`,
    params: [JSON.stringify(ids), ...e.params, ids.length],
  };
}

/**
 * Deletes the chosen rows, but only while they are still eligible (class condition, scope, no hold) and the
 * receipt that records the delete exists (inserted earlier in the same batch).
 */
export function deleteChunkStmt(
  db: D1Database,
  cls: SweepTable,
  scope: Scope,
  cutoffs: Cutoffs,
  ids: readonly string[],
  receiptId: string,
): D1PreparedStatement {
  const e = eligible(cls, scope, cutoffs);
  const params = [JSON.stringify(ids), ...e.params, receiptId];
  const where = `${IN_IDS(cls)} AND (${e.sql}) AND EXISTS (SELECT 1 FROM retention_receipts WHERE id = ?)`;
  switch (cls) {
    case 'scans':
      return stmt(db, `DELETE FROM scans WHERE ${where}`, params);
    case 'scan_offline':
      return stmt(db, `DELETE FROM scan_offline_reads WHERE ${where}`, params);
    case 'pass_notes':
      return stmt(db, `DELETE FROM pass_notes WHERE ${where}`, params);
    case 'scan_help':
      return stmt(db, `DELETE FROM scan_help_requests WHERE ${where}`, params);
    case 'scan_gates':
      return stmt(db, `DELETE FROM scan_gates WHERE ${where}`, params);
    case 'scan_presence':
      return stmt(db, `DELETE FROM scan_presence WHERE ${where}`, params);
    case 'events':
      return stmt(db, `DELETE FROM pass_events WHERE ${where}`, params);
    case 'delivery':
      return stmt(db, `DELETE FROM outbox WHERE ${where}`, params);
    case 'photos':
      return stmt(db, `DELETE FROM member_photos WHERE ${where}`, params);
  }
}

/**
 * Photos only, in the delete's batch and gated on its receipt: the delete trigger stages a rollback hold for
 * each object, which a later cleanup job would restore. Move each hold to the deletion queue and drop it, so the
 * rows, the receipt and the queued object delete commit together or not at all.
 */
export function photoRetireStmts(
  db: D1Database,
  ids: readonly string[],
  receiptId: string,
  now: number,
): D1PreparedStatement[] {
  const ofPasses = `c.kind = 'photo' AND c.next_row IS NULL AND c.pass_id IN (SELECT value FROM json_each(?))
    AND EXISTS (SELECT 1 FROM retention_receipts WHERE id = ?)`;
  const list = JSON.stringify(ids);
  return [
    stmt(
      db,
      `INSERT INTO pass_transfer_asset_gc (r2_key, transfer_id, source_pass_id, retired_at, next_attempt_at)
       SELECT c.r2_key, NULL, NULL, ?, ? FROM pass_transfer_asset_candidates c
       WHERE ${ofPasses}
         AND NOT EXISTS (SELECT 1 FROM pass_transfer_asset_gc gc WHERE gc.r2_key = c.r2_key)
       GROUP BY c.r2_key`,
      [now, now, list, receiptId],
    ),
    stmt(db, `DELETE FROM pass_transfer_asset_candidates AS c WHERE ${ofPasses}`, [
      list,
      receiptId,
    ]),
  ];
}

/** Ended roll calls: older than the cutoff, in the scope, and not under a hold (org-wide, or on a pass on the call). */
function rollCallsEligible(scope: Scope, cutoffs: Cutoffs) {
  const sc = scopeSql('roll_calls', scope);
  return {
    sql: `roll_calls.mode = 'live' AND roll_calls.ended_at < ? AND ${sc.sql}
       AND NOT EXISTS (SELECT 1 FROM retention_holds h WHERE h.released_at IS NULL AND h.org_id = roll_calls.org_id
         AND (h.pass_id IS NULL
           OR EXISTS (SELECT 1 FROM roll_call_marks m WHERE m.roll_call_id = roll_calls.id AND m.pass_id = h.pass_id)
           OR EXISTS (SELECT 1 FROM json_each(roll_calls.snapshot) j WHERE json_extract(j.value, '$.passId') = h.pass_id)))`,
    params: [cutoffs.cutoff, ...sc.params],
  };
}

/** The next ended roll calls past the scans cutoff, never a held one. They leave with the scans window. */
export async function selectRollCalls(
  db: D1Database,
  scope: Scope,
  cutoffs: Cutoffs,
): Promise<string[]> {
  const e = rollCallsEligible(scope, cutoffs);
  const rows = await all<{ id: string }>(
    db,
    `SELECT roll_calls.id AS id FROM roll_calls WHERE ${e.sql} LIMIT ${CHUNK}`,
    e.params,
  );
  return rows.map((r) => r.id);
}

/** A receipt-insert condition: exactly `ids.length` of the chosen calls are still eligible. */
export function rollCallsGate(scope: Scope, cutoffs: Cutoffs, ids: readonly string[]) {
  const e = rollCallsEligible(scope, cutoffs);
  return {
    sql: `(SELECT count(*) FROM roll_calls WHERE roll_calls.id IN (SELECT value FROM json_each(?)) AND ${e.sql}) = ?`,
    params: [JSON.stringify(ids), ...e.params, ids.length],
  };
}

/** Deletes the chosen calls (their marks cascade) only while eligible and the receipt exists. */
export function deleteRollCallsStmt(
  db: D1Database,
  scope: Scope,
  cutoffs: Cutoffs,
  ids: readonly string[],
  receiptId: string,
): D1PreparedStatement {
  const e = rollCallsEligible(scope, cutoffs);
  return stmt(
    db,
    `DELETE FROM roll_calls WHERE roll_calls.id IN (SELECT value FROM json_each(?)) AND (${e.sql}) AND EXISTS (SELECT 1 FROM retention_receipts WHERE id = ?)`,
    [JSON.stringify(ids), ...e.params, receiptId],
  );
}
