import { all, chunk, placeholders, run } from '../../platform/db.ts';
import { platformOpenSql } from '../idp/invitations/repo-platform.ts';

/** Closes open requests whose linked invitation was accepted. */
export const materializeDone = (db: D1Database, now: number) =>
  run(
    db,
    `UPDATE access_requests SET status = 'done', updated_at = ?,
       done_at = (SELECT min(p.accepted_at) FROM platform_invitations p WHERE p.access_request_id = access_requests.id AND p.accepted_at IS NOT NULL)
     WHERE status = 'open'
       AND EXISTS (SELECT 1 FROM platform_invitations p WHERE p.access_request_id = access_requests.id AND p.accepted_at IS NOT NULL)`,
    [now],
  );

/** One slice of declined or done requests that ended before `cutoff`. */
export const deleteEnded = (db: D1Database, cutoff: number, limit: number) =>
  run(
    db,
    `DELETE FROM access_requests WHERE id IN (
       SELECT id FROM access_requests
       WHERE (status = 'declined' AND declined_at < ?) OR (status = 'done' AND done_at < ?) LIMIT ?)`,
    [cutoff, cutoff, limit],
  );

/** One slice of open requests nobody acted on: no live or accepted invitation, last submitted before `cutoff`. */
export async function deleteStale(db: D1Database, now: number, cutoff: number, limit: number) {
  const open = platformOpenSql('p', now);
  // Selected first: the invitation test is too deep to sit inside a DELETE.
  const ids = await all<{ id: string }>(
    db,
    `SELECT r.id FROM access_requests r
     WHERE r.status = 'open' AND r.last_submitted_at < ?
       AND NOT EXISTS (SELECT 1 FROM platform_invitations p WHERE p.access_request_id = r.id
         AND (p.accepted_at IS NOT NULL OR (${open.sql})))
     LIMIT ?`,
    [cutoff, ...open.params, limit],
  );
  let changes = 0;
  for (const part of chunk(ids.map((r) => r.id)))
    changes += (
      await run(
        db,
        `DELETE FROM access_requests WHERE status = 'open' AND id IN (${placeholders(part.length)})`,
        part,
      )
    ).changes;
  return { changes };
}

export async function deleteByEmails(db: D1Database, emails: readonly string[]): Promise<number> {
  let rows = 0;
  for (const part of chunk([...emails])) {
    rows += (
      await run(
        db,
        `DELETE FROM access_requests WHERE email IN (${placeholders(part.length)})`,
        part,
      )
    ).changes;
  }
  return rows;
}
