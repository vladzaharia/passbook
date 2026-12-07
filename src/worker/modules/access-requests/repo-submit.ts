import type { AccessRequest } from '../../../shared/contracts/access-request.ts';
import { batch, stmt } from '../../platform/db.ts';

/**
 * Stores a submission. A request already accepted is closed first, so a resubmit starts a new row; otherwise a
 * second submit from an open address only counts: the stored fields never change.
 */
export async function upsertRequest(
  db: D1Database,
  id: string,
  request: AccessRequest,
  now: number,
): Promise<{ id: string; resubmit: boolean }> {
  const [, upsert] = await batch(db, [
    stmt(
      db,
      `UPDATE access_requests SET status = 'done', updated_at = ?,
         done_at = (SELECT min(p.accepted_at) FROM platform_invitations p WHERE p.access_request_id = access_requests.id AND p.accepted_at IS NOT NULL)
       WHERE email = ? AND status = 'open'
         AND EXISTS (SELECT 1 FROM platform_invitations p WHERE p.access_request_id = access_requests.id AND p.accepted_at IS NOT NULL)`,
      [now, request.email],
    ),
    stmt(
      db,
      `INSERT INTO access_requests (id, email, name, org_name, role, org_url, size, plan, purpose, message, time_zone,
         status, submit_count, created_at, last_submitted_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'open', 1, ?, ?, ?)
       ON CONFLICT(email) WHERE status = 'open' DO UPDATE SET
         submit_count = access_requests.submit_count + 1,
         last_submitted_at = excluded.last_submitted_at, updated_at = excluded.updated_at
       RETURNING id, submit_count`,
      [
        id,
        request.email,
        request.name,
        request.org,
        request.role,
        request.orgUrl,
        request.size,
        request.plan,
        request.purpose,
        request.message,
        request.timeZone,
        now,
        now,
        now,
      ],
    ),
  ]);
  const row = (upsert?.results as { id: string; submit_count: number }[] | undefined)?.[0];
  if (!row) throw new Error('access request upsert returned no row');
  return { id: row.id, resubmit: row.submit_count > 1 };
}
