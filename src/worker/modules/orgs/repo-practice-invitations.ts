import { all, first } from '../../platform/db.ts';

export interface PracticeInvitationRow {
  id: string;
  email: string;
  createdAt: number;
  revokedAt: number | null;
  acceptedAt: number | null;
  /** From the audit trail (invitations are immutable and keep no creator); a resend counts as its successor's creation. */
  createdBy: string | null;
}

interface Raw {
  id: string;
  email: string;
  created_at: number;
  revoked_at: number | null;
  accepted_at: number | null;
  created_by: string | null;
}

const CREATOR = `(SELECT a.actor_id FROM audit_log a
    WHERE a.org_id = i.org_id AND a.action IN ('org_invitation.create', 'org_invitation.resend')
      AND a.target_id = i.id AND a.actor_type = 'user' LIMIT 1)`;

const toRow = (r: Raw): PracticeInvitationRow => ({
  id: r.id,
  email: r.email,
  createdAt: r.created_at,
  revokedAt: r.revoked_at,
  acceptedAt: r.accepted_at,
  createdBy: r.created_by,
});

export async function invitationForPractice(
  db: D1Database,
  orgId: string,
  id: string,
): Promise<PracticeInvitationRow | null> {
  const row = await first<Raw>(
    db,
    `SELECT i.id, i.email, i.created_at, i.revoked_at, i.accepted_at, ${CREATOR} AS created_by
     FROM org_invitations i WHERE i.org_id = ? AND i.id = ?`,
    [orgId, id],
  );
  return row ? toRow(row) : null;
}

/** Pending invitations this person made at or after `since`. */
export async function pendingInvitationsBy(
  db: D1Database,
  orgId: string,
  userId: string,
  since: number,
): Promise<PracticeInvitationRow[]> {
  const rows = await all<Raw>(
    db,
    `SELECT i.id, i.email, i.created_at, i.revoked_at, i.accepted_at, ${CREATOR} AS created_by
     FROM org_invitations i
     WHERE i.org_id = ? AND i.revoked_at IS NULL AND i.accepted_at IS NULL AND i.created_at >= ?
     ORDER BY i.created_at, i.id`,
    [orgId, since],
  );
  return rows.map(toRow).filter((r) => r.createdBy === userId);
}
