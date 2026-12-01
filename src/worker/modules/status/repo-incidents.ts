import { all, first, stmt } from '../../platform/db.ts';

export type IncidentComponent =
  | 'api'
  | 'apple_push'
  | 'email'
  | 'webhooks'
  | 'google'
  | 'samsung'
  | 'scanning';
export type IncidentStatus = 'investigating' | 'identified' | 'monitoring' | 'resolved';
export type IncidentImpact = 'notice' | 'degraded' | 'outage';

/** The admin row. The public reader selects fewer columns: no audience, author or withdrawn time. */
export interface IncidentRow {
  id: string;
  title: string;
  component: IncidentComponent | null;
  audience: 'all' | 'orgs';
  status: IncidentStatus;
  impact: IncidentImpact;
  updated_at: number;
  resolved_at: number | null;
  started_at: number;
  withdrawn_at: number | null;
  title_edited_at: number | null;
}
export type PublicRow = Omit<IncidentRow, 'audience' | 'withdrawn_at'>;
export interface UpdateRow {
  id: string;
  incident_id: string;
  status: IncidentStatus;
  impact: IncidentImpact;
  body: string;
  posted_at: number;
  posted_by: string | null;
  edited_at: number | null;
}
export type PublicUpdateRow = Omit<UpdateRow, 'posted_by'>;
export interface TargetRow {
  incident_id: string;
  org_id: string;
  name: string;
}

const PUBLIC_COLS =
  'id, title, component, status, impact, updated_at, resolved_at, started_at, title_edited_at';
const ADMIN_COLS = `${PUBLIC_COLS}, audience, withdrawn_at`;
/** 'plans' is reserved: no reader accepts it. */
const KNOWN = `audience IN ('all', 'orgs')`;

/** Platform-wide notes only, filtered here: a targeted note never leaves the database on the public path. */
const PUBLIC_WHERE = `audience = 'all' AND withdrawn_at IS NULL AND (resolved_at IS NULL OR resolved_at >= ?)`;

export async function publicIncidents(
  db: D1Database,
  since: number,
): Promise<{ notes: PublicRow[]; updates: PublicUpdateRow[] }> {
  const [notes, updates] = await db.batch([
    stmt(
      db,
      `SELECT ${PUBLIC_COLS} FROM status_incidents WHERE ${PUBLIC_WHERE} ORDER BY started_at DESC LIMIT 20`,
      [since],
    ),
    stmt(
      db,
      `SELECT id, incident_id, status, impact, body, posted_at, edited_at FROM status_incident_updates
       WHERE incident_id IN (SELECT id FROM status_incidents WHERE ${PUBLIC_WHERE} ORDER BY started_at DESC LIMIT 20)
       ORDER BY posted_at DESC, id DESC`,
      [since],
    ),
  ]);
  return {
    notes: (notes?.results ?? []) as PublicRow[],
    updates: (updates?.results ?? []) as PublicUpdateRow[],
  };
}

async function adminRead(
  db: D1Database,
  where: string,
  params: (string | number)[],
  limit: number,
): Promise<{ notes: IncidentRow[]; updates: UpdateRow[]; targets: TargetRow[] }> {
  const ids = `SELECT id FROM status_incidents WHERE ${where} ORDER BY (resolved_at IS NULL AND withdrawn_at IS NULL) DESC, started_at DESC LIMIT ${limit}`;
  const [notes, updates, targets] = await db.batch([
    stmt(
      db,
      `SELECT ${ADMIN_COLS} FROM status_incidents WHERE id IN (${ids}) ORDER BY (resolved_at IS NULL AND withdrawn_at IS NULL) DESC, started_at DESC`,
      params,
    ),
    stmt(
      db,
      `SELECT id, incident_id, status, impact, body, posted_at, posted_by, edited_at FROM status_incident_updates
       WHERE incident_id IN (${ids}) ORDER BY posted_at DESC, id DESC`,
      params,
    ),
    stmt(
      db,
      `SELECT t.incident_id, t.org_id, o.name FROM status_incident_orgs t JOIN orgs o ON o.id = t.org_id
       WHERE t.incident_id IN (${ids}) ORDER BY o.name`,
      params,
    ),
  ]);
  return {
    notes: (notes?.results ?? []) as IncidentRow[],
    updates: (updates?.results ?? []) as UpdateRow[],
    targets: (targets?.results ?? []) as TargetRow[],
  };
}

/** Every open note first (an old one must stay actionable), then those closed in the window. */
export const adminIncidents = (db: D1Database, since: number) =>
  adminRead(
    db,
    `${KNOWN} AND ((withdrawn_at IS NULL AND (resolved_at IS NULL OR resolved_at >= ?)) OR withdrawn_at >= ?)`,
    [since, since],
    100,
  );

export const adminIncident = (db: D1Database, id: string) =>
  adminRead(db, `${KNOWN} AND id = ?`, [id], 1);

export const getIncident = (db: D1Database, id: string) =>
  first<IncidentRow>(db, `SELECT ${ADMIN_COLS} FROM status_incidents WHERE id = ? AND ${KNOWN}`, [
    id,
  ]);

export const updateCount = async (db: D1Database, id: string): Promise<number> =>
  (
    await first<{ n: number }>(
      db,
      'SELECT count(*) AS n FROM status_incident_updates WHERE incident_id = ?',
      [id],
    )
  )?.n ?? 0;

export const insertIncidentStmt = (
  db: D1Database,
  row: {
    id: string;
    title: string;
    component: IncidentComponent | null;
    audience: 'all' | 'orgs';
    status: IncidentStatus;
    impact: IncidentImpact;
    at: number;
    createdBy: string | null;
  },
) =>
  stmt(
    db,
    `INSERT INTO status_incidents (id, title, component, audience, status, impact, updated_at, started_at, created_by)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      row.id,
      row.title,
      row.component,
      row.audience,
      row.status,
      row.impact,
      row.at,
      row.at,
      row.createdBy,
    ],
  );

/** Titles change while the note is open and for a day after it resolves; never after a withdraw. */
export const EDIT_WINDOW_MS = 86_400_000;
export const editTitleStmt = (db: D1Database, id: string, title: string, at: number) =>
  stmt(
    db,
    `UPDATE status_incidents SET title = ?, title_edited_at = ?
     WHERE id = ? AND ${KNOWN} AND withdrawn_at IS NULL AND (resolved_at IS NULL OR resolved_at >= ?)`,
    [title, at, id, at - EDIT_WINDOW_MS],
  );
export const TITLE_EDITED_CONDITION = `EXISTS (SELECT 1 FROM status_incidents WHERE id = ? AND title_edited_at = ?)`;

/** Once: a second withdraw keeps the first time and changes no row. */
export const withdrawStmt = (db: D1Database, id: string, at: number) =>
  stmt(
    db,
    `UPDATE status_incidents SET withdrawn_at = ? WHERE id = ? AND ${KNOWN} AND withdrawn_at IS NULL`,
    [at, id],
  );
/** Binds `[id, at, id]`: this call's withdraw, and no withdraw audit row yet. */
export const WITHDRAWN_CONDITION = `EXISTS (SELECT 1 FROM status_incidents WHERE id = ? AND withdrawn_at = ?)
   AND NOT EXISTS (SELECT 1 FROM audit_log WHERE target_type = 'status_incident' AND target_id = ?
     AND action = 'status.incident.withdraw')`;

export const noteTexts = (db: D1Database, id: string) =>
  all<{ text: string }>(
    db,
    `SELECT title AS text FROM status_incidents WHERE id = ?
     UNION ALL SELECT body FROM status_incident_updates WHERE incident_id = ?`,
    [id, id],
  );
