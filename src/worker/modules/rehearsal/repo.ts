import { all, first, run } from '../../platform/db.ts';

export interface PracticeRow {
  orgId: string;
  userId: string;
  lessonId: string;
  piece: string | null;
  entityKind: string;
  entityId: string;
  createdAt: number;
}

interface Raw {
  org_id: string;
  user_id: string;
  lesson_id: string;
  piece: string | null;
  entity_kind: string;
  entity_id: string;
  created_at: number;
}

const COLUMNS = 'org_id, user_id, lesson_id, piece, entity_kind, entity_id, created_at';

const toRow = (r: Raw): PracticeRow => ({
  orgId: r.org_id,
  userId: r.user_id,
  lessonId: r.lesson_id,
  piece: r.piece,
  entityKind: r.entity_kind,
  entityId: r.entity_id,
  createdAt: r.created_at,
});

/** My practice entities in one org, newest first, optionally of one lesson. */
export async function practiceOf(
  db: D1Database,
  orgId: string,
  userId: string,
  lessonId?: string,
): Promise<PracticeRow[]> {
  const rows = await all<Raw>(
    db,
    `SELECT ${COLUMNS} FROM rehearsal_practice
     WHERE org_id = ? AND user_id = ?${lessonId ? ' AND lesson_id = ?' : ''}
     ORDER BY created_at DESC, entity_id DESC`,
    lessonId ? [orgId, userId, lessonId] : [orgId, userId],
  );
  return rows.map(toRow);
}

export async function practiceOfPiece(
  db: D1Database,
  orgId: string,
  userId: string,
  piece: string,
): Promise<PracticeRow | null> {
  const row = await first<Raw>(
    db,
    `SELECT ${COLUMNS} FROM rehearsal_practice WHERE org_id = ? AND user_id = ? AND piece = ?`,
    [orgId, userId, piece],
  );
  return row ? toRow(row) : null;
}

export async function practiceOfEntity(
  db: D1Database,
  orgId: string,
  kind: string,
  id: string,
): Promise<PracticeRow | null> {
  const row = await first<Raw>(
    db,
    `SELECT ${COLUMNS} FROM rehearsal_practice WHERE org_id = ? AND entity_kind = ? AND entity_id = ?`,
    [orgId, kind, id],
  );
  return row ? toRow(row) : null;
}

/** Returns true when the row was written; false when the entity or the piece already has one. */
export async function insertPractice(db: D1Database, row: PracticeRow): Promise<boolean> {
  const result = await run(
    db,
    `INSERT OR IGNORE INTO rehearsal_practice (${COLUMNS}) VALUES (?, ?, ?, ?, ?, ?, ?)`,
    [row.orgId, row.userId, row.lessonId, row.piece, row.entityKind, row.entityId, row.createdAt],
  );
  return result.changes > 0;
}

export async function deletePractice(
  db: D1Database,
  orgId: string,
  kind: string,
  id: string,
): Promise<void> {
  await run(
    db,
    'DELETE FROM rehearsal_practice WHERE org_id = ? AND entity_kind = ? AND entity_id = ?',
    [orgId, kind, id],
  );
}

/** Forgets my rows of one lesson without touching their entities; returns how many. */
export async function deletePracticeOfLesson(
  db: D1Database,
  orgId: string,
  userId: string,
  lessonId: string,
): Promise<number> {
  const result = await run(
    db,
    'DELETE FROM rehearsal_practice WHERE org_id = ? AND user_id = ? AND lesson_id = ?',
    [orgId, userId, lessonId],
  );
  return result.changes;
}

/** My `started` row of this lesson: null when I have not started it; `startedAt` is null for a row from before starts were stamped. */
export async function lessonStartedAt(
  db: D1Database,
  userId: string,
  lessonId: string,
): Promise<{ startedAt: number | null } | null> {
  const row = await first<{ started_at: number | null }>(
    db,
    `SELECT started_at FROM user_tours WHERE user_id = ? AND tour_id = ? AND status = 'started'`,
    [userId, lessonId],
  );
  return row ? { startedAt: row.started_at } : null;
}

/** Who made a pass; null when the pass is gone or made by no signed-in person. */
export async function passCreator(
  db: D1Database,
  orgId: string,
  passId: string,
): Promise<string | null> {
  const row = await first<{ created_by: string | null }>(
    db,
    'SELECT created_by FROM passes WHERE id = ? AND org_id = ?',
    [passId, orgId],
  );
  return row?.created_by ?? null;
}

/** Whether a template has a Live pass or a Live release, so it is not practice any more. */
export async function templateIsLive(db: D1Database, templateId: string): Promise<boolean> {
  const row = await first<{ found: number }>(
    db,
    `SELECT 1 AS found WHERE EXISTS (SELECT 1 FROM passes WHERE template_id = ? AND mode = 'live')
       OR EXISTS (SELECT 1 FROM template_releases WHERE template_id = ? AND mode = 'live')`,
    [templateId, templateId],
  );
  return !!row;
}

/** An organization invitation as practice sees it: the address, its state, and who sent it (from the audit trail). */
export async function invitationOf(
  db: D1Database,
  orgId: string,
  id: string,
): Promise<{
  email: string;
  createdAt: number;
  revokedAt: number | null;
  acceptedAt: number | null;
  createdBy: string | null;
} | null> {
  const row = await first<{
    email: string;
    created_at: number;
    revoked_at: number | null;
    accepted_at: number | null;
    created_by: string | null;
  }>(
    db,
    `SELECT i.email, i.created_at, i.revoked_at, i.accepted_at,
       (SELECT a.actor_id FROM audit_log a
         WHERE a.org_id = i.org_id AND a.action = 'org_invitation.create' AND a.target_id = i.id
           AND a.actor_type = 'user' LIMIT 1) AS created_by
     FROM org_invitations i WHERE i.org_id = ? AND i.id = ?`,
    [orgId, id],
  );
  return row
    ? {
        email: row.email,
        createdAt: row.created_at,
        revokedAt: row.revoked_at,
        acceptedAt: row.accepted_at,
        createdBy: row.created_by,
      }
    : null;
}
