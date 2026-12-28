import { first } from '../../platform/db.ts';
import type { DecisionRequest } from './repo-decision-read.ts';

export interface ResetInvitation {
  id: string;
  requestId: string;
  caseId: string;
  kioskOrigin: number;
  passId: string;
  relationshipId: string;
  relationshipGeneration: number;
  policyEpoch: number;
  requestRevision: number;
  checkRevision: number;
  noticeDigest: string;
  scannerId: string;
  sessionId: string;
  staffId: string;
  actionId: string;
  admissionOperationKey: string;
  expiresAt: number;
  state: 'open' | 'approved' | 'used' | 'cancelled';
}
export function activeReset(db: D1Database, row: DecisionRequest, now: number) {
  return first<ResetInvitation>(
    db,
    `SELECT i.id,i.case_id AS caseId,CASE WHEN origin.invitation_id IS NULL THEN 0 ELSE 1 END AS kioskOrigin,i.request_id AS requestId,i.pass_id AS passId,i.relationship_id AS relationshipId,
    i.relationship_generation AS relationshipGeneration,i.policy_epoch AS policyEpoch,i.request_revision AS requestRevision,
    i.check_revision AS checkRevision,i.notice_digest AS noticeDigest,i.scanner_id AS scannerId,i.session_id AS sessionId,
    i.staff_id AS staffId,i.action_id AS actionId,i.admission_operation_key AS admissionOperationKey,i.expires_at AS expiresAt,i.state
    FROM profile_reset_invitations i JOIN profile_desk_cases c ON c.org_id=i.org_id AND c.mode=i.mode AND c.pass_id=i.pass_id AND c.id=i.case_id AND c.state='resolved'
    JOIN profile_desk_proofs proof ON proof.org_id=c.org_id AND proof.mode=c.mode AND proof.pass_id=c.pass_id AND proof.id=c.proof_id
    JOIN profile_desk_challenges challenge ON challenge.org_id=proof.org_id AND challenge.mode=proof.mode AND challenge.id=proof.challenge_id AND challenge.cancelled_at IS NULL
    JOIN profile_desk_permissions permission ON permission.org_id=i.org_id AND permission.mode=i.mode AND permission.staff_id=i.staff_id AND permission.may_reset=1 AND permission.may_open=1 AND permission.revision=challenge.permission_revision
    LEFT JOIN profile_kiosk_reset_origins origin ON origin.org_id=i.org_id AND origin.mode=i.mode AND origin.pass_id=i.pass_id AND origin.invitation_id=i.id
    JOIN scanners scanner ON scanner.id=i.scanner_id AND scanner.org_id=i.org_id AND scanner.mode=i.mode AND scanner.revoked_at IS NULL AND (scanner.staff_id=i.staff_id OR origin.invitation_id IS NOT NULL)
    JOIN scanning_devices device ON device.scanner_id=scanner.id AND device.session_id=i.session_id
    JOIN scanning_sessions session ON session.id=i.session_id AND session.org_id=i.org_id AND session.mode=i.mode AND session.status='active'
    WHERE i.org_id=? AND i.mode=? AND i.pass_id=? AND i.request_id=? AND i.relationship_id=? AND i.relationship_generation=?
      AND i.request_revision=? AND i.policy_epoch=? AND i.state='open' AND i.expires_at>? ORDER BY i.created_at DESC LIMIT 1`,
    [
      row.orgId,
      row.mode,
      row.passId,
      row.id,
      row.relationshipId,
      row.relationshipGeneration,
      row.revision,
      row.policyEpoch,
      now,
    ],
  );
}
export function resetReceipt(
  db: D1Database,
  row: DecisionRequest,
  userId: string,
  keyHash: string,
) {
  return first<{
    id: string;
    invitationId: string;
    sessionHash: string;
    bodyDigest: string;
    expiresAt: number;
  }>(
    db,
    `SELECT a.id,a.invitation_id AS invitationId,a.session_id_hash AS sessionHash,a.body_digest AS bodyDigest,i.expires_at AS expiresAt FROM profile_reset_approvals a JOIN profile_reset_invitations i ON i.org_id=a.org_id AND i.mode=a.mode AND i.pass_id=a.pass_id AND i.id=a.invitation_id
    WHERE a.org_id=? AND a.mode=? AND a.pass_id=? AND a.request_id=? AND a.actor_user_id=? AND a.key_hash=?`,
    [row.orgId, row.mode, row.passId, row.id, userId, keyHash],
  );
}
