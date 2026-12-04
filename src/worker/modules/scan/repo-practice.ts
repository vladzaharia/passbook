import { all, first, run, stmt } from '../../platform/db.ts';

export interface PracticeKitRow {
  live_session_id: string;
  org_id: string;
  test_session_id: string;
  edition: string;
  synced_at: number;
}

export interface PracticePassRow {
  pass_id: string;
  persona_id: string;
  template_id: string;
  staff_id: string | null;
  generation: number;
}

export const kitRow = (db: D1Database, liveSessionId: string) =>
  first<PracticeKitRow>(
    db,
    `SELECT live_session_id,org_id,test_session_id,edition,synced_at FROM scan_practice_kits WHERE live_session_id=?`,
    [liveSessionId],
  );

export const zoneIdsOf = async (db: D1Database, sessionId: string) =>
  (
    await all<{ zone_id: string }>(
      db,
      'SELECT zone_id FROM scanning_session_zones WHERE session_id=? ORDER BY sort,zone_id',
      [sessionId],
    )
  ).map((r) => r.zone_id);

export interface MirrorWrite {
  orgId: string;
  liveSessionId: string;
  testSessionId: string;
  edition: string;
  name: string;
  accepts: string | null;
  settings: string;
  timeZone: string;
  hours: string | null;
  hold: string | null;
  remoteApprovals: number;
  zoneIds: string[];
  createdBy: string;
  now: number;
  create: boolean;
}

/** Inserts or overwrites the mirror and its kit row, with the zone links, in one batch. */
export function mirrorStatements(db: D1Database, w: MirrorWrite): D1PreparedStatement[] {
  const out: D1PreparedStatement[] = [];
  if (w.create) {
    out.push(
      stmt(
        db,
        `INSERT INTO scanning_sessions (id,org_id,mode,name,status,accepts,settings,time_zone,hours,hold,remote_approvals,created_at,updated_at,created_by)
         VALUES (?,?,'test',?,'active',?,?,?,?,?,?,?,?,?)`,
        [
          w.testSessionId,
          w.orgId,
          w.name,
          w.accepts,
          w.settings,
          w.timeZone,
          w.hours,
          w.hold,
          w.remoteApprovals,
          w.now,
          w.now,
          w.createdBy,
        ],
      ),
      stmt(
        db,
        `INSERT INTO scan_practice_kits (live_session_id,org_id,test_session_id,edition,synced_at,created_at)
         VALUES (?,?,?,?,?,?)`,
        [w.liveSessionId, w.orgId, w.testSessionId, w.edition, w.now, w.now],
      ),
    );
  } else {
    out.push(
      stmt(
        db,
        `UPDATE scanning_sessions SET name=?,status='active',accepts=?,settings=?,time_zone=?,hours=?,hold=?,remote_approvals=?,updated_at=?
         WHERE id=? AND org_id=? AND mode='test'`,
        [
          w.name,
          w.accepts,
          w.settings,
          w.timeZone,
          w.hours,
          w.hold,
          w.remoteApprovals,
          w.now,
          w.testSessionId,
          w.orgId,
        ],
      ),
      stmt(
        db,
        'UPDATE scan_practice_kits SET edition=?,synced_at=? WHERE live_session_id=? AND org_id=?',
        [w.edition, w.now, w.liveSessionId, w.orgId],
      ),
      stmt(db, 'DELETE FROM scanning_session_zones WHERE session_id=?', [w.testSessionId]),
    );
  }
  w.zoneIds.forEach((zoneId, sort) => {
    out.push(
      stmt(
        db,
        'INSERT INTO scanning_session_zones (session_id,zone_id,sort) VALUES (?,?,?)',
        [w.testSessionId, zoneId, sort],
      ),
    );
  });
  return out;
}

export const currentPasses = (db: D1Database, liveSessionId: string, staffId: string | null) =>
  all<PracticePassRow>(
    db,
    `SELECT pass_id,persona_id,template_id,staff_id,generation FROM scan_practice_passes
     WHERE live_session_id=? AND archived_at IS NULL AND (staff_id IS NULL OR staff_id=?)
     ORDER BY persona_id,template_id,generation`,
    [liveSessionId, staffId],
  );

export const registerPass = (
  db: D1Database,
  p: {
    passId: string;
    orgId: string;
    liveSessionId: string;
    personaId: string;
    staffId: string | null;
    templateId: string;
    generation: number;
    now: number;
  },
) =>
  run(
    db,
    `INSERT INTO scan_practice_passes (pass_id,org_id,live_session_id,persona_id,staff_id,template_id,generation,created_at)
     VALUES (?,?,?,?,?,?,?,?)`,
    [p.passId, p.orgId, p.liveSessionId, p.personaId, p.staffId, p.templateId, p.generation, p.now],
  );

/** Retires one person's current passes; the next create takes the next generation. */
export const archiveStaffPasses = (
  db: D1Database,
  liveSessionId: string,
  staffId: string,
  now: number,
) =>
  run(
    db,
    `UPDATE scan_practice_passes SET archived_at=? WHERE live_session_id=? AND staff_id=? AND archived_at IS NULL`,
    [now, liveSessionId, staffId],
  );

export const lastGeneration = async (db: D1Database, liveSessionId: string, staffId: string) =>
  (
    await first<{ g: number | null }>(
      db,
      'SELECT MAX(generation) AS g FROM scan_practice_passes WHERE live_session_id=? AND staff_id=?',
      [liveSessionId, staffId],
    )
  )?.g ?? 0;

export const resetCount = async (db: D1Database, liveSessionId: string, staffId: string) =>
  (
    await first<{ n: number }>(
      db,
      `SELECT COUNT(DISTINCT generation) AS n FROM scan_practice_passes
       WHERE live_session_id=? AND staff_id=? AND archived_at IS NOT NULL`,
      [liveSessionId, staffId],
    )
  )?.n ?? 0;

export const staffExists = (db: D1Database, orgId: string, staffId: string) =>
  first<{ id: string }>(db, 'SELECT id FROM scan_staff WHERE id=? AND org_id=?', [staffId, orgId]);

export interface PracticeScanRow {
  id: string;
  at: number;
  outcome: 'ok' | 'heads_up' | 'refused' | null;
  reason: string | null;
  persona_id: string | null;
}

/** One person's practice scans, newest first: Test scans in the mirror, never a Live row. */
export const practiceScans = (
  db: D1Database,
  orgId: string,
  testSessionId: string,
  staffId: string,
  limit: number,
) =>
  all<PracticeScanRow>(
    db,
    `SELECT s.id,s.at,s.outcome,s.reason,p.persona_id FROM scans s
     LEFT JOIN scan_practice_passes p ON p.pass_id=s.pass_id
     WHERE s.org_id=? AND s.mode='test' AND s.session_id=? AND s.staff_id=?
     ORDER BY s.at DESC,s.id DESC LIMIT ?`,
    [orgId, testSessionId, staffId, limit],
  );

/** The Practice label on a persona pass: its title is the persona's name, its subtitle says what it is. */
export const labelPass = (db: D1Database, orgId: string, passId: string, title: string) =>
  run(
    db,
    `UPDATE passes SET display_title=?,display_subtitle='Practice' WHERE id=? AND org_id=? AND mode='test'`,
    [title, passId, orgId],
  );
