import { all, batch, chunk, first, run, type SqlValue, stmt } from '../../platform/db.ts';
import type { RequestRow } from './repo.ts';
import type { PassRef } from './repo-grants.ts';

/** `data_request_passes` takes five bound values a row; 18 rows stay under D1's 100. */
const ROWS = 18;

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
  /** An erasure starts only after this: the job's lease is held until then, and the holder can withdraw. */
  graceUntil: number | null;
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
         (id, org_id, user_id, kind, state, phase, note, created_at, due_at, row_version, subject_key, erase_lease_until)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?)`,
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
        r.graceUntil,
      ],
    ),
    ...chunk(refs, ROWS).map((part) =>
      stmt(
        db,
        `INSERT INTO data_request_passes (request_id, pass_ref, pass_id, scrub_id, fence) VALUES ${part.map(() => '(?, ?, ?, ?, ?)').join(', ')}`,
        part.flatMap((p): SqlValue[] => [r.id, p.ref, p.id, p.id, p.fence]),
      ),
    ),
  ];
  await batch(db, statements);
}

/**
 * Only the holder's own request, while it is open or an erasure still inside its grace (nothing erased yet).
 * The email and note go with the close.
 */
export async function withdrawHolderRequest(
  db: D1Database,
  userId: string,
  id: string,
  now: number,
): Promise<boolean> {
  const { changes } = await run(
    db,
    `UPDATE data_requests
     SET state = 'withdrawn', closed_at = ?, closed_by = ?, contact_email = NULL, note = NULL, row_version = row_version + 1
     WHERE id = ? AND user_id = ?
       AND (state = 'open'
         OR (state = 'erasing' AND phase = 'passes' AND erase_last_at IS NULL AND erase_lease_until > ?))`,
    [now, `u:${userId}`, id, userId, now],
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

/** Every org with a pass the person holds, however old or voided: what `matchPasses` would find. */
export const listMyOrgs = (db: D1Database, userId: string) =>
  all<{ orgId: string; name: string }>(
    db,
    `SELECT o.id AS orgId, o.name AS name FROM orgs o
     WHERE o.id IN (SELECT p.org_id FROM passes p WHERE p.owner_user_id = ?
       OR p.holder_email IN (SELECT email FROM user_emails WHERE user_id = ?))
     ORDER BY o.name, o.id`,
    [userId, userId],
  );
