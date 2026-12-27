import { STEP_UP_SECONDS } from '../../../shared/sign-in.ts';
import { tenantCheck } from '../../platform/authority-cond.ts';
import { all, first } from '../../platform/db.ts';
import { type StopScope, stopCaseCheck } from '../people/repo-profile-stop.ts';
import type { ScanActor } from './actor.ts';
import type { Review } from './repo-profile-checks.ts';

export interface ResetReview {
  caseId: string;
  invitationId: string;
  approvalId: string;
  passId: string;
  requestId: string;
  scannerId: string;
  sessionId: string;
  staffId: string;
  actionId: string;
  operationKey: string;
  noticeDigest: string;
  expiresAt: number;
  state: string;
  sessionHash: string;
  profileRevision: number;
  recoveryEpoch: number;
  accessRevision: number;
  actorUserId: string;
  viewId: string | null;
  viewExpiresAt: number | null;
  outcome: 'matched' | 'mismatch' | null;
  outcomeKey: string | null;
  consumedAt: number | null;
  staffAuthEpoch: number | null;
  actorDigest: string | null;
}
export function resetReview(db: D1Database, actor: ScanActor, id: string) {
  return first<ResetReview>(
    db,
    `SELECT i.id invitationId,i.case_id caseId,i.pass_id passId,i.request_id requestId,i.scanner_id scannerId,i.session_id sessionId,
    i.staff_id staffId,i.action_id actionId,i.admission_operation_key operationKey,i.notice_digest noticeDigest,i.expires_at expiresAt,i.state,
    approval.id approvalId,approval.session_id_hash sessionHash,approval.profile_revision profileRevision,approval.recovery_epoch recoveryEpoch,
    approval.access_revision accessRevision,approval.actor_user_id actorUserId,
    view.id viewId,view.expires_at viewExpiresAt,view.outcome,view.outcome_key outcomeKey,view.consumed_at consumedAt,
    view.staff_auth_epoch staffAuthEpoch,view.actor_digest actorDigest
    FROM profile_reset_invitations i JOIN profile_reset_approvals approval ON approval.org_id=i.org_id AND approval.mode=i.mode
      AND approval.pass_id=i.pass_id AND approval.request_id=i.request_id AND approval.invitation_id=i.id
    LEFT JOIN profile_reset_views view ON view.org_id=i.org_id AND view.mode=i.mode AND view.invitation_id=i.id
    WHERE i.org_id=? AND i.mode=? AND i.id=?`,
    [actor.orgId, actor.mode, id],
  );
}
export function resetFields(db: D1Database, actor: ScanActor, approvalId: string) {
  return all<{ output: string; version: string; assurance: string }>(
    db,
    `SELECT output,field_version version,assurance FROM profile_reset_fields
    WHERE org_id=? AND mode=? AND approval_id=? ORDER BY output`,
    [actor.orgId, actor.mode, approvalId],
  );
}
export function resetCheck(
  row: Review,
  reset: ResetReview,
  now: number,
  fields: { output: string; version: string; assurance: string }[],
  stop?: StopScope,
) {
  const pins = JSON.stringify([
    reset.invitationId,
    reset.approvalId,
    row.requestId,
    row.relationshipId,
    row.relationshipGeneration,
    row.ownerGeneration,
    row.credentialGeneration,
    row.lifecycleGeneration,
    row.requestRevision,
    row.checkRevision ?? 0,
    row.policyEpoch,
    reset.scannerId,
    reset.sessionId,
    reset.staffId,
    reset.actionId,
    reset.operationKey,
    reset.noticeDigest,
    reset.sessionHash,
    reset.actorUserId,
    reset.profileRevision,
    reset.recoveryEpoch,
    reset.accessRevision,
    row.terms,
  ]);
  const base = tenantCheck(
    'lineage',
    `EXISTS(SELECT 1 FROM profile_reset_invitations i
    JOIN profile_reset_approvals approval ON approval.org_id={org} AND approval.mode={mode} AND approval.pass_id=i.pass_id AND approval.request_id=i.request_id AND approval.invitation_id=i.id
    JOIN profile_desk_cases c ON c.org_id={org} AND c.mode={mode} AND c.pass_id=i.pass_id AND c.id=i.case_id AND c.state='resolved'
    JOIN profile_desk_proofs proof ON proof.org_id={org} AND proof.mode={mode} AND proof.pass_id=c.pass_id AND proof.id=c.proof_id
    JOIN profile_desk_challenges challenge ON challenge.org_id={org} AND challenge.mode={mode} AND challenge.id=proof.challenge_id AND challenge.cancelled_at IS NULL
    JOIN profile_desk_permissions permission ON permission.org_id={org} AND permission.mode={mode} AND permission.staff_id=i.staff_id AND permission.may_open=1 AND permission.may_reset=1 AND permission.revision=challenge.permission_revision
    JOIN profile_relationships r ON r.org_id={org} AND r.mode={mode} AND r.pass_id=i.pass_id AND r.id=i.relationship_id AND r.relationship_generation=i.relationship_generation AND r.ended_at IS NULL
    JOIN subject_links l ON l.org_id={org} AND l.mode={mode} AND l.id=r.subject_link_id AND l.ended_at IS NULL
    JOIN test_people person ON person.org_id={org} AND person.mode={mode} AND person.id=l.test_person_id AND person.status='active'
    JOIN users u ON u.id=person.user_id AND u.status='active'
    JOIN sessions customer ON customer.id_hash=approval.session_id_hash AND customer.user_id=u.id AND approval.actor_user_id=u.id AND customer.revoked_at IS NULL
    JOIN profile_requests q ON q.org_id={org} AND q.mode={mode} AND q.pass_id=i.pass_id AND q.id=i.request_id AND q.relationship_id=i.relationship_id AND q.relationship_generation=i.relationship_generation
    JOIN pass_profile_policies policy ON policy.org_id={org} AND policy.mode={mode} AND policy.pass_id=q.pass_id AND policy.id=q.pass_policy_id
    JOIN profile_sharing_policies approved ON approved.org_id={org} AND approved.mode={mode} AND approved.policy_id=policy.policy_id AND approved.version=policy.policy_version AND approved.terms_json=policy.terms_json AND approved.retired_at IS NULL
    LEFT JOIN profile_checks checkrow ON checkrow.org_id={org} AND checkrow.mode={mode} AND checkrow.subject_id=r.subject_id
      AND checkrow.family_id=policy.family_id AND checkrow.recipient_id=json_extract(policy.terms_json,'$.recipientId') AND checkrow.action=policy.action
    JOIN pass_profile_policy_epochs epoch ON epoch.org_id={org} AND epoch.mode={mode} AND epoch.pass_id=i.pass_id
    JOIN passes pass ON pass.org_id={org} AND pass.mode={mode} AND pass.id=i.pass_id
    WHERE i.org_id={org} AND i.mode={mode} AND i.pass_id=? AND i.state='approved' AND i.expires_at>? AND policy.required=1 AND pass.status='active' AND pass.deleted_at IS NULL AND pass.removed_at IS NULL AND pass.test_data_quarantined=0
    AND NOT EXISTS(SELECT 1 FROM pass_credential_transfers transfer WHERE transfer.pass_id=pass.id AND transfer.state='pending')
    AND json_array(i.id,approval.id,q.id,r.id,r.relationship_generation,pass.owner_generation,pass.credential_generation,
      pass.lifecycle_generation,q.revision,COALESCE(checkrow.revision,0),epoch.epoch,i.scanner_id,i.session_id,i.staff_id,i.action_id,i.admission_operation_key,
      i.notice_digest,approval.session_id_hash,approval.actor_user_id,person.profile_revision,person.recovery_epoch,u.access_revision,policy.terms_json)=?
    AND json_array(i.request_revision=q.revision,i.check_revision=COALESCE(checkrow.revision,0),i.policy_epoch=epoch.epoch,COALESCE(checkrow.suppressed,0),
      pass.owner_generation=proof.owner_generation,pass.credential_generation=proof.credential_generation,pass.lifecycle_generation=proof.lifecycle_generation,
      approval.profile_revision=person.profile_revision,approval.recovery_epoch=person.recovery_epoch,approval.access_revision=u.access_revision,
      customer.client,customer.amr,customer.scope_org_id,customer.auth_time>=?,customer.auth_time<=?,customer.expires_at>?,customer.idle_expires_at>?,
      EXISTS(SELECT 1 FROM auth_identities identity WHERE identity.user_id=u.id AND identity.provider='pocketid' AND identity.created_at<=customer.created_at))
      =json_array(1,1,1,${stop ? 0 : 1},1,1,1,1,1,1,'web','oidc',NULL,1,1,1,1,1)
    AND (SELECT json_group_array(json_array(output,field_version,assurance)) FROM (SELECT f.output,f.field_version,f.assurance FROM profile_reset_fields f
      WHERE f.org_id={org} AND f.mode={mode} AND f.pass_id=i.pass_id AND f.request_id=i.request_id AND f.invitation_id=i.id AND f.approval_id=approval.id ORDER BY f.output))=?)`,
    [
      row.passId,
      now,
      pins,
      now - STEP_UP_SECONDS * 1000,
      now,
      now,
      now,
      JSON.stringify(fields.map((f) => [f.output, f.version, f.assurance])),
    ],
  );
  if (!stop) return base;
  const bounded = stopCaseCheck(stop, now);
  return {
    reason: 'lineage' as const,
    ok: (b: Parameters<typeof base.ok>[0], scope: Parameters<typeof base.ok>[1]) =>
      stop.caseId === reset.caseId ? `(${base.ok(b, scope)}) AND (${bounded.ok(b, scope)})` : '0',
  };
}

export function matchedReset(
  viewId: string,
  passId: string,
  invitationId: string,
  now: number,
  staffId: string,
  auth: number,
  actorDigest: string,
) {
  return tenantCheck(
    'lineage',
    `EXISTS(SELECT 1 FROM profile_reset_views v WHERE v.org_id={org} AND v.mode={mode}
      AND v.id=? AND v.pass_id=? AND v.invitation_id=? AND v.outcome='matched' AND v.consumed_at IS NULL AND v.expires_at>?
      AND v.staff_id=? AND v.staff_auth_epoch=? AND v.actor_digest=?)`,
    [viewId, passId, invitationId, now, staffId, auth, actorDigest],
  );
}
