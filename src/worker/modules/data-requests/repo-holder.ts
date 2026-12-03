import { all, batch, chunk, first, run, type SqlValue, stmt } from '../../platform/db.ts';
import type { RequestRow } from './repo.ts';
import type { PassRef } from './repo-grants.ts';

/** `data_request_passes` takes three bound values a row; 30 rows stay under D1's 100. */
const ROWS = 30;

export interface HolderRequest {
  id: string;
  orgId: string;
  userId: string;
  kind: 'export' | 'erasure';
  state: 'open' | 'erasing';
  note: string | null;
  now: number;
  dueAt: number;
  subjectKey: string;
}

/**
 * A holder files for themself. No tenant grant fits: the caller has no org capability, only the session
 * that owns the passes the request names (`passes` matched on `owner_user_id` by the service).
 */
export async function insertHolderRequest(
  db: D1Database,
  r: HolderRequest,
  refs: PassRef[],
): Promise<void> {
  const statements = [
    stmt(
      db,
      `INSERT INTO data_requests
         (id, org_id, user_id, kind, state, phase, note, created_at, due_at, row_version, subject_key)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?)`,
      [
        r.id,
        r.orgId,
        r.userId,
        r.kind,
        r.state,
        r.state === 'erasing' ? 'passes' : null,
        r.note,
        r.now,
        r.dueAt,
        r.subjectKey,
      ],
    ),
    ...chunk(refs, ROWS).map((part) =>
      stmt(
        db,
        `INSERT INTO data_request_passes (request_id, pass_ref, pass_id) VALUES ${part.map(() => '(?, ?, ?)').join(', ')}`,
        part.flatMap((p): SqlValue[] => [r.id, p.ref, p.id]),
      ),
    ),
  ];
  await batch(db, statements);
}

/** Only the holder's own request, only while it is open. The email goes with the close. */
export async function withdrawHolderRequest(
  db: D1Database,
  userId: string,
  id: string,
  now: number,
): Promise<boolean> {
  const { changes } = await run(
    db,
    `UPDATE data_requests
     SET state = 'withdrawn', closed_at = ?, closed_by = ?, contact_email = NULL, row_version = row_version + 1
     WHERE id = ? AND user_id = ? AND state = 'open'`,
    [now, `u:${userId}`, id, userId],
  );
  return changes === 1;
}

export interface MineRow extends RequestRow {
  org_name: string;
}

export const listMine = (db: D1Database, userId: string) =>
  all<MineRow>(
    db,
    `SELECT r.*, o.name AS org_name FROM data_requests r JOIN orgs o ON o.id = r.org_id
     WHERE r.user_id = ? ORDER BY r.created_at DESC, r.id DESC LIMIT 100`,
    [userId],
  );

export const getMine = (db: D1Database, userId: string, id: string) =>
  first<MineRow>(
    db,
    `SELECT r.*, o.name AS org_name FROM data_requests r JOIN orgs o ON o.id = r.org_id
     WHERE r.user_id = ? AND r.id = ?`,
    [userId, id],
  );
