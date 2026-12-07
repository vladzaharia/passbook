import { writePart } from '../../platform/authority-include.ts';
import { first, stmt } from '../../platform/db.ts';
import { EDIT_WINDOW_MS, type IncidentImpact, type IncidentStatus } from './repo-incidents.ts';

export const MAX_UPDATES = 50;
/** The closing update always fits: a full note can still be resolved. */
export const MAX_UPDATES_WITH_CLOSE = MAX_UPDATES + 1;

/**
 * `posted_at` is computed in the insert, strictly after the note's latest update, so two racing writers never tie
 * and the trigger applies the later insert. Inserts only while the note is open and below the cap, so the normal path never reaches the trigger's abort and
 * a lost race writes nothing (the caller then finds its update missing).
 */
export const insertUpdateStmt = (
  db: D1Database,
  row: {
    id: string;
    incidentId: string;
    status: IncidentStatus;
    impact: IncidentImpact;
    body: string;
    at: number;
    by: string | null;
  },
) =>
  stmt(
    db,
    `INSERT INTO status_incident_updates (id, incident_id, status, impact, body, posted_at, posted_by)
     SELECT ?, ?, ?, ?, ?, max(?, (SELECT updated_at + 1 FROM status_incidents WHERE id = ?)), ?
     WHERE EXISTS (SELECT 1 FROM status_incidents WHERE id = ? AND resolved_at IS NULL AND withdrawn_at IS NULL
         AND audience IN ('all', 'orgs'))
       AND (SELECT count(*) FROM status_incident_updates WHERE incident_id = ?) < ${row.status === 'resolved' ? MAX_UPDATES_WITH_CLOSE : MAX_UPDATES}`,
    [
      row.id,
      row.incidentId,
      row.status,
      row.impact,
      row.body,
      row.at,
      row.incidentId,
      row.by,
      row.incidentId,
      row.incidentId,
    ],
  );

/** The first update of a new note: the note row is already in the same batch. */
export const insertFirstUpdatePart = (row: {
  id: string;
  incidentId: string;
  status: IncidentStatus;
  impact: IncidentImpact;
  body: string;
  at: number;
  by: string | null;
}) =>
  writePart(
    `INSERT INTO status_incident_updates (id, incident_id, status, impact, body, posted_at, posted_by)
     SELECT ?, ?, ?, ?, ?, ?, ? WHERE {grant}`,
    [row.id, row.incidentId, row.status, row.impact, row.body, row.at, row.by],
  );

export const UPDATE_EXISTS_CONDITION = `EXISTS (SELECT 1 FROM status_incident_updates WHERE id = ?)`;

export const getUpdate = (db: D1Database, incidentId: string, id: string) =>
  first<{ id: string; body: string; posted_at: number }>(
    db,
    'SELECT id, body, posted_at FROM status_incident_updates WHERE id = ? AND incident_id = ?',
    [id, incidentId],
  );

/** A body changes within a day of posting, on a note that is not withdrawn. */
export const editUpdateStmt = (
  db: D1Database,
  incidentId: string,
  id: string,
  body: string,
  at: number,
) =>
  stmt(
    db,
    `UPDATE status_incident_updates SET body = ?, edited_at = ?
     WHERE id = ? AND incident_id = ? AND posted_at >= ?
       AND EXISTS (SELECT 1 FROM status_incidents WHERE id = ? AND withdrawn_at IS NULL)`,
    [body, at, id, incidentId, at - EDIT_WINDOW_MS, incidentId],
  );
export const UPDATE_EDITED_CONDITION = `EXISTS (SELECT 1 FROM status_incident_updates WHERE id = ? AND edited_at = ?)`;
