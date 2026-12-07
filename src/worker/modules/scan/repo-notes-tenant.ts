import { all } from '../../platform/db.ts';
import type { NoteRow } from './repo-notes.ts';

/** A pass's notes for an org key, newest first. The caller has already proved the pass is its org's, in its mode. */
export function listPassNotes(
  db: D1Database,
  q: { orgId: string; mode: string; passId: string; generation: number; limit: number },
): Promise<NoteRow[]> {
  return all<NoteRow>(
    db,
    `SELECT id, created_at, body, author_name, author_staff_id, scanner_id, edited_at FROM pass_notes
     WHERE org_id = ? AND mode = ? AND pass_id = ? AND credential_generation = ?
     ORDER BY created_at DESC, id DESC LIMIT ?`,
    [q.orgId, q.mode, q.passId, q.generation, q.limit],
  );
}
