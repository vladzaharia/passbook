import { all, first, run } from '../../platform/db.ts';

export interface RosterRow {
  id: string;
  template_id: string;
  template_version: string;
  personalization: string;
  status: 'active' | 'voided';
  removed_at: number | null;
  deleted_at: number | null;
  scan_code: string | null;
  /** The active printed ticket's 128-bit roster hash, if the pass has one. */
  print_hash: string | null;
  /** An active print under a key version that no longer verifies: devices drop it, the list never carries it. */
  retired_print_hash: string | null;
  /** A check-in gate in the session's scope says the pass is in. */
  inside: 0 | 1;
  /** The pass's template version `scan.acceptedCodes` as JSON, or null. */
  template_codes: string | null;
  /** The pass's own check-in `acceptedCodes` as JSON, or null. */
  pass_codes: string | null;
}

export interface VoidedPrint {
  pass_id: string;
  roster_hash: string;
}

export interface RosterScope {
  orgId: string;
  mode: 'live' | 'test';
  templateIds: readonly string[];
  /** Gate scopes that count as "already in" for this session (event or venue day). */
  gateScopes: readonly string[];
  /** Only passes or gates changed since this instant; null reads everything. */
  since: number | null;
  /** With `since`: a change no pass row shows (org set, an event's window) moved some refusals, so every pass is read. */
  all?: boolean;
  /** Key versions print codes verify under (`livePrintKeyVersions`). */
  printKeyVersions: readonly number[];
}

/**
 * One page of passes in scope, by id. Event pass filters are applied by the caller: the page is
 * bounded by `limit` before them, so `after` always moves forward.
 */
export const rosterPage = (
  db: D1Database,
  scope: RosterScope,
  after: string,
  limit: number,
): Promise<RosterRow[]> =>
  all<RosterRow>(
    db,
    `SELECT p.id, p.template_id, p.template_version, p.personalization, p.status, p.removed_at, p.deleted_at,
            p.scan_code,
            (SELECT pp.roster_hash FROM pass_prints pp WHERE pp.pass_id = p.id AND pp.status = 'active'
               AND pp.code_key_version IN (SELECT value FROM json_each(?))) AS print_hash,
            (SELECT pp.roster_hash FROM pass_prints pp WHERE pp.pass_id = p.id AND pp.status = 'active'
               AND pp.code_key_version NOT IN (SELECT value FROM json_each(?))) AS retired_print_hash,
            EXISTS (SELECT 1 FROM scan_gates g
                    WHERE g.pass_id = p.id AND g.kind = 'check_in' AND g.state IN ('in', 'used')
                      AND g.scope IN (SELECT value FROM json_each(?))) AS inside,
            (SELECT json_extract(tv.manifest, '$.scan.acceptedCodes') FROM template_versions tv
              WHERE tv.template_id = p.template_id AND tv.version = p.template_version) AS template_codes,
            (SELECT json_extract(ci.rules, '$.acceptedCodes') FROM pass_check_in ci WHERE ci.pass_id = p.id) AS pass_codes
     FROM passes p
     WHERE p.org_id = ? AND p.mode = ? AND p.id > ? AND p.profile_required = 0
       AND NOT EXISTS (SELECT 1 FROM admission_allocations unit WHERE unit.pass_id=p.id AND unit.state='active')
       AND p.template_id IN (SELECT value FROM json_each(?))
       ${
         scope.since === null || scope.all
           ? ''
           : `AND (p.modified_at >= ?
            OR EXISTS (SELECT 1 FROM scan_gates c WHERE c.pass_id = p.id AND c.kind = 'check_in' AND c.last_at >= ?)
            OR EXISTS (SELECT 1 FROM pass_channels ch WHERE ch.pass_id = p.id AND ch.set_at >= ?)
            OR EXISTS (SELECT 1 FROM pass_prints x WHERE x.pass_id = p.id AND (x.created_at >= ? OR x.voided_at >= ?))
            OR EXISTS (SELECT 1 FROM pass_rolling r WHERE r.pass_id = p.id AND COALESCE(r.rotated_at, r.created_at) >= ?)
            OR EXISTS (SELECT 1 FROM pass_quad_codes qc WHERE qc.pass_id = p.id AND qc.source = 'pass' AND (qc.created_at >= ? OR qc.retired_at >= ?))
            OR EXISTS (SELECT 1 FROM pass_prints r WHERE r.pass_id = p.id AND r.status = 'active'
                       AND r.code_key_version NOT IN (SELECT value FROM json_each(?)))
            OR EXISTS (SELECT 1 FROM pass_check_in k WHERE k.pass_id = p.id AND k.updated_at >= ?)
            OR EXISTS (SELECT 1 FROM templates t WHERE t.id = p.template_id AND t.updated_at >= ?))`
       }
     ORDER BY p.id LIMIT ?`,
    [
      JSON.stringify(scope.printKeyVersions),
      JSON.stringify(scope.printKeyVersions),
      JSON.stringify(['', ...scope.gateScopes]),
      scope.orgId,
      scope.mode,
      after,
      JSON.stringify(scope.templateIds),
      ...(scope.since === null || scope.all
        ? []
        : [
            scope.since,
            scope.since,
            scope.since,
            scope.since,
            scope.since,
            scope.since,
            scope.since,
            scope.since,
            JSON.stringify(scope.printKeyVersions),
            scope.since,
            scope.since,
          ]),
      limit,
    ],
  );

/** Prints that ended at or after `since` on the given passes: the device drops their hashes. */
export const voidedPrintsSince = (
  db: D1Database,
  passIds: readonly string[],
  since: number,
): Promise<VoidedPrint[]> =>
  all<VoidedPrint>(
    db,
    `SELECT pass_id, roster_hash FROM pass_prints
     WHERE status = 'voided' AND voided_at >= ? AND pass_id IN (SELECT value FROM json_each(?))`,
    [since, JSON.stringify(passIds)],
  );

/** Scan codes a New code rotated out at or after `since`: the device drops their hashes. */
export const rotatedCodesSince = (
  db: D1Database,
  passIds: readonly string[],
  since: number,
): Promise<VoidedPrint[]> =>
  all<VoidedPrint>(
    db,
    `SELECT pass_id, old_roster_hash AS roster_hash FROM scan_code_rotations
     WHERE old_roster_hash IS NOT NULL AND rotated_at >= ? AND pass_id IN (SELECT value FROM json_each(?))`,
    [since, JSON.stringify(passIds)],
  );

/** The offline record of a key, if any: whether it exists, and the scan its first run produced (a replay after the session closed returns that answer). A record with no scan means the first run stopped before it. */
export const offlineReadOf = async (db: D1Database, actorKey: string, key: string) => {
  const row = (
    await all<{ scan_id: string | null; reason: string | null }>(
      db,
      'SELECT scan_id, reason FROM scan_offline_reads WHERE actor_key = ? AND idempotency_key = ?',
      [actorKey, key],
    )
  )[0];
  return {
    recorded: row !== undefined,
    scanId: row?.scan_id ?? null,
    tagImport: row?.reason?.startsWith('tag_import_') === true,
  };
};

export interface OfflineRead {
  id: string;
  actorKey: string;
  idempotencyKey: string;
  orgId: string;
  mode: 'live' | 'test';
  sessionId: string | null;
  scannerId: string | null;
  door: 'listed' | 'unverified' | 'refused';
  scanId: string | null;
  outcome: 'ok' | 'heads_up' | 'refused';
  reason: string | null;
  conflict: boolean;
  /** Dated before the door's last contact or its list: recorded at server time. */
  late: boolean;
  clientTs: number;
  recordedTs: number;
  syncedAt: number;
  /** The door's claim of who made the read; never an attribution. */
  claimedStaffId: string | null;
}

/** One row per uploaded read. A second upload of the same key keeps the first row. */
export const recordOfflineRead = (db: D1Database, r: OfflineRead) =>
  run(
    db,
    `INSERT OR IGNORE INTO scan_offline_reads (id, pass_id, actor_key, idempotency_key, org_id, mode, session_id,
       scanner_id, door, scan_id, outcome, reason, conflict, late, client_ts, recorded_ts, synced_at, claimed_staff_id)
     VALUES (?, (SELECT pass_id FROM scans WHERE id = ?), ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      r.id,
      r.scanId,
      r.actorKey,
      r.idempotencyKey,
      r.orgId,
      r.mode,
      r.sessionId,
      r.scannerId,
      r.door,
      r.scanId,
      r.outcome,
      r.reason,
      r.conflict ? 1 : 0,
      r.late ? 1 : 0,
      r.clientTs,
      r.recordedTs,
      r.syncedAt,
      r.claimedStaffId,
    ],
  );

export interface SessionChange {
  at: number;
  status: string;
  mode: string;
  prev_status: string;
  prev_mode: string;
  /** Hours, hold and zone as JSON after the change; null on rows from before they were kept. */
  timing: string | null;
  prev_timing: string | null;
}

/** The session's status, offline mode and timing changes, kept by a trigger in the edit's own statement. */
export const sessionChanges = (db: D1Database, sessionId: string) =>
  all<SessionChange>(
    db,
    `SELECT at, status, mode, prev_status, prev_mode, timing, prev_timing FROM scan_session_changes
     WHERE session_id = ? ORDER BY at`,
    [sessionId],
  );

/** When the door last downloaded its list: a listed read cannot be older. */
export const touchRosterAt = (db: D1Database, scannerId: string, orgId: string, now: number) =>
  run(
    db,
    `INSERT INTO scan_offline_state (scanner_id, org_id, online_at, roster_at) VALUES (?, ?, 0, ?)
     ON CONFLICT (scanner_id) DO UPDATE SET roster_at = excluded.roster_at WHERE excluded.roster_at > roster_at`,
    [scannerId, orgId, now],
  );

/** When the door last downloaded its list, or 0. */
export const rosterAtOf = async (db: D1Database, scannerId: string): Promise<number> =>
  (
    await all<{ roster_at: number }>(
      db,
      'SELECT roster_at FROM scan_offline_state WHERE scanner_id = ?',
      [scannerId],
    )
  )[0]?.roster_at ?? 0;

/**
 * Whether a door's accepted codes may have moved since `since` without a pass row changing: the org's set
 * was written, or an event's window opened or closed (it admits a pass only while open). A change to the
 * scanner's or an event's own set moves the config epoch instead, which restarts the list.
 */
export async function acceptedCodesChangedSince(
  db: D1Database,
  orgId: string,
  eventIds: readonly string[],
  since: number,
  now: number,
): Promise<boolean> {
  const row = await first<{ n: number }>(
    db,
    `SELECT (SELECT COUNT(*) FROM settings WHERE scope = ? AND key = 'scan.acceptedCodes' AND updated_at >= ?)
          + (SELECT COUNT(*) FROM scan_events WHERE id IN (SELECT value FROM json_each(?))
               AND ((opens_at >= ? AND opens_at <= ?) OR (closes_at >= ? AND closes_at <= ?))) AS n`,
    [`org:${orgId}`, since, JSON.stringify(eventIds), since, now, since, now],
  );
  return (row?.n ?? 0) > 0;
}
