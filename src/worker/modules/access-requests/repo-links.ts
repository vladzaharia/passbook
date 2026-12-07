import { all, first, stmt } from '../../platform/db.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { auditStmt } from '../audit/repo.ts';
import type { AuditActorType } from '../audit/types.ts';
import { platformOpenSql } from '../idp/invitations/repo-platform.ts';
import type { InvitationRow } from './repo.ts';

/** True when `requestId` cannot take a new invitation: missing, not open, or another invitation is live or accepted. */
const BLOCKED = (now: number, invitationId: string) => {
  const open = platformOpenSql('p', now);
  return {
    sql: `(NOT EXISTS (SELECT 1 FROM access_requests r WHERE r.id = ? AND r.status = 'open')
      OR EXISTS (SELECT 1 FROM platform_invitations p WHERE p.access_request_id = ? AND p.id != ?
        AND (p.accepted_at IS NOT NULL OR (${open.sql}))))`,
    params: (id: string) => [id, id, invitationId, ...open.params],
  };
};

export async function requestBlocked(db: D1Database, id: string, now: number): Promise<boolean> {
  const b = BLOCKED(now, '');
  const row = await first<{ blocked: number }>(db, `SELECT ${b.sql} AS blocked`, b.params(id));
  return row?.blocked === 1;
}

/**
 * Statements for the invitation's own batch: the guard aborts it (malformed JSON) when the request is no longer
 * pending, then the request is touched and the audit row written. Revoked and expired links never block.
 */
export function markInvitedStmts(
  ctx: ServiceContext,
  input: {
    requestId: string;
    invitationId: string;
    now: number;
    /** Who invited; the audit row is the system's when absent. */
    actor?: { actorType: AuditActorType; actorId: string | null };
  },
): D1PreparedStatement[] {
  const db = ctx.env.DB;
  const b = BLOCKED(input.now, input.invitationId);
  return [
    stmt(db, `SELECT json('{') WHERE ${b.sql}`, b.params(input.requestId)),
    stmt(db, 'UPDATE access_requests SET updated_at = ? WHERE id = ?', [
      input.now,
      input.requestId,
    ]),
    auditStmt(db, ctx, {
      actorType: input.actor?.actorType ?? 'system',
      actorId: input.actor?.actorId ?? null,
      action: 'access_request.invite',
      targetType: 'access_request',
      targetId: input.requestId,
      detail: { invitationId: input.invitationId },
    }),
  ];
}

export function linkedInvitations(db: D1Database, id: string, now: number) {
  const open = platformOpenSql('p', now);
  return all<InvitationRow>(
    db,
    `SELECT p.id, p.created_at,
       CASE WHEN p.accepted_at IS NOT NULL THEN 'accepted' WHEN p.revoked_at IS NOT NULL THEN 'revoked'
         WHEN ${open.sql} THEN 'pending' WHEN p.claim_until <= ? THEN 'expired' ELSE 'revoked' END AS state
     FROM platform_invitations p WHERE p.access_request_id = ? ORDER BY p.created_at DESC, p.id`,
    [...open.params, now, id],
  );
}
