import { all, first, run, stmt } from '../../platform/db.ts';

export interface PracticeKitRow {
  live_session_id: string;
  org_id: string;
  test_session_id: string;
  template_id: string | null;
  not_found_code: string;
  edition: string;
  synced_at: number;
}

export interface PracticePassRow {
  pass_id: string;
  persona_id: string;
  template_id: string;
  staff_id: string | null;
  generation: number;
  scan_code: string | null;
  status: string;
}

const KIT = `SELECT live_session_id,org_id,test_session_id,template_id,not_found_code,edition,synced_at
  FROM scan_practice_kits`;

export const kitRow = (db: D1Database, orgId: string, liveSessionId: string) =>
  first<PracticeKitRow>(db, `${KIT} WHERE org_id=? AND live_session_id=?`, [orgId, liveSessionId]);

/** The kit whose mirror a scanner is paired to. */
export const kitByMirror = (db: D1Database, orgId: string, testSessionId: string) =>
  first<PracticeKitRow>(db, `${KIT} WHERE org_id=? AND test_session_id=?`, [orgId, testSessionId]);

export const zoneIdsOf = async (db: D1Database, orgId: string, sessionId: string) =>
  (
    await all<{ zone_id: string }>(
      db,
      `SELECT z.zone_id FROM scanning_session_zones z JOIN scanning_sessions s ON s.id=z.session_id
       WHERE z.session_id=? AND s.org_id=? ORDER BY z.sort,z.zone_id`,
      [sessionId, orgId],
    )
  ).map((r) => r.zone_id);

export const insertKit = (db: D1Database, k: PracticeKitRow & { created_at: number }) =>
  run(
    db,
    `INSERT INTO scan_practice_kits
       (live_session_id,org_id,test_session_id,template_id,not_found_code,edition,synced_at,created_at)
     VALUES (?,?,?,?,?,?,?,?)`,
    [
      k.live_session_id,
      k.org_id,
      k.test_session_id,
      k.template_id,
      k.not_found_code,
      k.edition,
      k.synced_at,
      k.created_at,
    ],
  );

export const updateKit = (db: D1Database, k: Omit<PracticeKitRow, 'not_found_code'>) =>
  stmt(
    db,
    `UPDATE scan_practice_kits SET test_session_id=?,template_id=?,edition=?,synced_at=?
     WHERE live_session_id=? AND org_id=?`,
    [k.test_session_id, k.template_id, k.edition, k.synced_at, k.live_session_id, k.org_id],
  );

/** The kit's shared passes and, with a staff id, that person's own; never a spare or another template's. */
export const currentPasses = (
  db: D1Database,
  orgId: string,
  liveSessionId: string,
  templateId: string,
  staffId: string | null,
) =>
  all<PracticePassRow>(
    db,
    `SELECT pp.pass_id,pp.persona_id,pp.template_id,pp.staff_id,pp.generation,p.scan_code,p.status
     FROM scan_practice_passes pp JOIN passes p ON p.id=pp.pass_id AND p.org_id=pp.org_id
     WHERE pp.org_id=? AND pp.live_session_id=? AND pp.template_id=? AND pp.archived_at IS NULL
       AND pp.slot=0 AND (pp.staff_id IS NULL OR pp.staff_id=?)
     ORDER BY pp.persona_id,pp.generation`,
    [orgId, liveSessionId, templateId, staffId],
  );

/** Unclaimed spares of one persona, by slot. */
export const spareSlots = async (
  db: D1Database,
  orgId: string,
  liveSessionId: string,
  templateId: string,
  personaId: string,
) =>
  (
    await all<{ slot: number }>(
      db,
      `SELECT slot FROM scan_practice_passes WHERE org_id=? AND live_session_id=? AND template_id=?
         AND persona_id=? AND staff_id IS NULL AND slot>0 AND archived_at IS NULL ORDER BY slot`,
      [orgId, liveSessionId, templateId, personaId],
    )
  ).map((r) => r.slot);

export const registerPass = (
  db: D1Database,
  p: {
    passId: string;
    orgId: string;
    liveSessionId: string;
    personaId: string;
    staffId: string | null;
    templateId: string;
    slot: number;
    generation: number;
    now: number;
  },
) =>
  run(
    db,
    `INSERT INTO scan_practice_passes
       (pass_id,org_id,live_session_id,persona_id,staff_id,template_id,slot,generation,created_at)
     VALUES (?,?,?,?,?,?,?,?,?)`,
    [
      p.passId,
      p.orgId,
      p.liveSessionId,
      p.personaId,
      p.staffId,
      p.templateId,
      p.slot,
      p.generation,
      p.now,
    ],
  );

/** Gives the lowest spare of a persona to one person. False when none is left. */
export const claimSpare = async (
  db: D1Database,
  c: {
    orgId: string;
    liveSessionId: string;
    templateId: string;
    personaId: string;
    staffId: string;
    generation: number;
  },
) =>
  (
    await run(
      db,
      `UPDATE scan_practice_passes SET staff_id=?,slot=0,generation=?
       WHERE pass_id=(SELECT pass_id FROM scan_practice_passes WHERE org_id=? AND live_session_id=?
         AND template_id=? AND persona_id=? AND staff_id IS NULL AND slot>0 AND archived_at IS NULL
         ORDER BY slot LIMIT 1)`,
      [c.staffId, c.generation, c.orgId, c.liveSessionId, c.templateId, c.personaId],
    )
  ).changes > 0;

/** Retires one person's current passes, in one kit or in every kit of the org. */
export const archiveStaffStmt = (
  db: D1Database,
  orgId: string,
  staffId: string,
  liveSessionId: string | null,
  now: number,
) =>
  liveSessionId === null
    ? stmt(
        db,
        `UPDATE scan_practice_passes SET archived_at=? WHERE org_id=? AND staff_id=? AND archived_at IS NULL`,
        [now, orgId, staffId],
      )
    : stmt(
        db,
        `UPDATE scan_practice_passes SET archived_at=?
         WHERE org_id=? AND staff_id=? AND archived_at IS NULL AND live_session_id=?`,
        [now, orgId, staffId, liveSessionId],
      );

/** Retires every pass of a kit on another template than its current one, spares included. */
export const archiveOtherTemplates = (
  db: D1Database,
  orgId: string,
  liveSessionId: string,
  templateId: string | null,
  now: number,
) =>
  templateId === null
    ? run(
        db,
        `UPDATE scan_practice_passes SET archived_at=?
         WHERE org_id=? AND live_session_id=? AND archived_at IS NULL`,
        [now, orgId, liveSessionId],
      )
    : run(
        db,
        `UPDATE scan_practice_passes SET archived_at=?
         WHERE org_id=? AND live_session_id=? AND archived_at IS NULL AND template_id<>?`,
        [now, orgId, liveSessionId, templateId],
      );

/** Retired passes still to void, oldest first, a bounded batch. */
export const retiredUnvoided = async (
  db: D1Database,
  orgId: string,
  liveSessionId: string,
  limit: number,
) =>
  (
    await all<{ pass_id: string }>(
      db,
      `SELECT pass_id FROM scan_practice_passes WHERE org_id=? AND live_session_id=?
         AND archived_at IS NOT NULL AND voided_at IS NULL ORDER BY archived_at,pass_id LIMIT ?`,
      [orgId, liveSessionId, limit],
    )
  ).map((r) => r.pass_id);

export const markVoided = (db: D1Database, orgId: string, passId: string, now: number) =>
  run(db, 'UPDATE scan_practice_passes SET voided_at=? WHERE org_id=? AND pass_id=?', [
    now,
    orgId,
    passId,
  ]);

/** The person's highest generation in a kit, current or retired; 0 before the first claim. */
export const lastGeneration = async (
  db: D1Database,
  orgId: string,
  liveSessionId: string,
  staffId: string,
) =>
  (
    await first<{ g: number | null }>(
      db,
      `SELECT MAX(generation) AS g FROM scan_practice_passes
       WHERE org_id=? AND live_session_id=? AND staff_id=?`,
      [orgId, liveSessionId, staffId],
    )
  )?.g ?? 0;

export const resetCount = async (
  db: D1Database,
  orgId: string,
  liveSessionId: string,
  staffId: string,
) =>
  (
    await first<{ n: number }>(
      db,
      `SELECT COUNT(DISTINCT generation) AS n FROM scan_practice_passes
       WHERE org_id=? AND live_session_id=? AND staff_id=? AND archived_at IS NOT NULL`,
      [orgId, liveSessionId, staffId],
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
     LEFT JOIN scan_practice_passes p ON p.pass_id=s.pass_id AND p.org_id=s.org_id
     WHERE s.org_id=? AND s.mode='test' AND s.session_id=? AND s.staff_id=?
     ORDER BY s.at DESC,s.id DESC LIMIT ?`,
    [orgId, testSessionId, staffId, limit],
  );
