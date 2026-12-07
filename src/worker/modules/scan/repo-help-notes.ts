import { all, first, run } from '../../platform/db.ts';

export interface HelpNoteRow {
  id: string;
  at: number;
  body: string;
}

export interface NewHelpNote extends HelpNoteRow {
  orgId: string;
  requestId: string;
  idempotencyKey: string;
}

export const helpNoteByKey = (db: D1Database, orgId: string, requestId: string, key: string) =>
  first<HelpNoteRow>(
    db,
    'SELECT id, at, body FROM scan_help_notes WHERE org_id = ? AND request_id = ? AND idempotency_key = ?',
    [orgId, requestId, key],
  );

export const helpNotesOf = (
  db: D1Database,
  orgId: string,
  requestId: string,
): Promise<HelpNoteRow[]> =>
  all<HelpNoteRow>(
    db,
    'SELECT id, at, body FROM scan_help_notes WHERE org_id = ? AND request_id = ? ORDER BY at, id',
    [orgId, requestId],
  );

/** Writes the note unless the request already holds its cap; false when it was refused. */
export async function insertHelpNote(
  db: D1Database,
  n: NewHelpNote,
  cap: number,
): Promise<boolean> {
  const done = await run(
    db,
    `INSERT INTO scan_help_notes (id, org_id, request_id, at, body, idempotency_key)
     SELECT ?, ?, ?, ?, ?, ? WHERE (SELECT COUNT(*) FROM scan_help_notes WHERE org_id = ? AND request_id = ?) < ?
     ON CONFLICT DO NOTHING`,
    [n.id, n.orgId, n.requestId, n.at, n.body, n.idempotencyKey, n.orgId, n.requestId, cap],
  );
  return done.changes > 0;
}
