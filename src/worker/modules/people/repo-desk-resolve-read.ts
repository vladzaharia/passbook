import { first } from '../../platform/db.ts';
import type { ScanActor } from '../scan/actor.ts';

export interface ResolveCase {
  id: string;
  passId: string;
  requestId: string;
  proofId: string;
  challengeId: string;
  revision: number;
  openKey: string;
  actionId: string;
  admissionOperationKey: string;
  createdAt: number;
  expiresAt: number;
}
export function resolveCaseOf(
  db: D1Database,
  actor: ScanActor,
  caseId: string,
  presentationId: string,
  digest: string,
  now: number,
) {
  return first<ResolveCase>(
    db,
    `SELECT c.id,c.pass_id AS passId,c.request_id AS requestId,c.proof_id AS proofId,
      proof.challenge_id AS challengeId,c.revision,c.operation_key AS openKey,c.action_id AS actionId,
      c.admission_operation_key AS admissionOperationKey,c.created_at AS createdAt,c.expires_at AS expiresAt
    FROM profile_desk_cases c JOIN profile_desk_proofs proof ON proof.org_id=c.org_id AND proof.mode=c.mode AND proof.pass_id=c.pass_id AND proof.id=c.proof_id
    JOIN profile_desk_presentations p ON p.org_id=c.org_id AND p.mode=c.mode AND p.pass_id=c.pass_id AND p.case_id=c.id
    WHERE c.org_id=? AND c.mode=? AND c.id=? AND p.id=? AND c.scanner_id=? AND c.session_id=? AND c.staff_id=?
      AND c.actor_digest=? AND c.state='open' AND c.expires_at>? AND p.consumed_at IS NULL AND p.expires_at>?`,
    [
      actor.orgId,
      actor.mode,
      caseId,
      presentationId,
      actor.scanner?.id,
      actor.scanningSession?.id,
      actor.staff?.id,
      digest,
      now,
      now,
    ],
  );
}
export function priorDeskResolution(db: D1Database, actor: ScanActor, key: string) {
  return first<{
    requestDigest: string;
    caseId: string;
    revision: number;
    action: 'reset' | 'skip';
    continuation: string | null;
    expiresAt: number | null;
    usedAt: number | null;
    invitationId: string | null;
    invitationState: string | null;
    invitationExpiry: number | null;
  }>(
    db,
    `SELECT e.request_digest AS requestDigest,e.case_id AS caseId,e.case_revision AS revision,e.action,
    (SELECT i.id FROM profile_reset_invitations i WHERE i.event_id=e.id) AS invitationId,
    (SELECT i.state FROM profile_reset_invitations i WHERE i.event_id=e.id) AS invitationState,
    (SELECT i.expires_at FROM profile_reset_invitations i WHERE i.event_id=e.id) AS invitationExpiry,
    (SELECT x.id FROM profile_check_exceptions x WHERE x.event_id=e.id) AS continuation,
    (SELECT x.expires_at FROM profile_check_exceptions x WHERE x.event_id=e.id) AS expiresAt,
    (SELECT x.used_at FROM profile_check_exceptions x WHERE x.event_id=e.id) AS usedAt FROM profile_desk_events e
    WHERE e.org_id=? AND e.mode=? AND e.scanner_id=? AND e.session_id=? AND e.staff_id=? AND e.operation_key=? AND e.action IN ('reset','skip')`,
    [actor.orgId, actor.mode, actor.scanner?.id, actor.scanningSession?.id, actor.staff?.id, key],
  );
}
