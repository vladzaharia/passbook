import type { AccessRequest } from '../../../shared/contracts/access-request.ts';
import { batch, stmt } from '../../platform/db.ts';

type StoredRequest = Omit<AccessRequest, 'turnstileToken'>;
interface StoredRow {
  id: string;
  submit_count: number;
  name: string;
  email: string;
  org_name: string;
  role: string | null;
  org_url: string | null;
  size: string;
  plan: string;
  purpose: string;
  message: string;
  time_zone: string;
}

/**
 * Stores a submission. A request already accepted is closed first, so a resubmit starts a new row; otherwise a
 * second submit from an open address only counts: the stored fields never change.
 */
export async function upsertRequest(
  db: D1Database,
  id: string,
  request: AccessRequest,
  now: number,
): Promise<{ id: string; resubmit: boolean; count: number; stored: StoredRequest }> {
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
       RETURNING id, submit_count, name, email, org_name, role, org_url, size, plan, purpose, message, time_zone`,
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
  const row = (upsert?.results as StoredRow[] | undefined)?.[0];
  if (!row) throw new Error('access request upsert returned no row');
  return {
    id: row.id,
    resubmit: row.submit_count > 1,
    count: row.submit_count,
    stored: {
      name: row.name,
      email: row.email,
      org: row.org_name,
      role: row.role,
      orgUrl: row.org_url,
      size: row.size,
      plan: row.plan,
      purpose: row.purpose,
      message: row.message,
      timeZone: row.time_zone,
    } as StoredRequest,
  };
}
