import { STEP_UP_SECONDS } from '../../../shared/sign-in.ts';
import { tenantCheck } from '../../platform/authority-cond.ts';
import { first } from '../../platform/db.ts';
import { type StopScope, stopCaseCheck } from '../people/repo-profile-stop.ts';
import type { ScanActor } from './actor.ts';
import type { Review } from './repo-profile-checks.ts';

export interface DeskSkip {
  caseId: string;
  id: string;
  passId: string;
  requestId: string;
  relationshipId: string;
  relationshipGeneration: number;
  policyEpoch: number;
  checkRevision: number;
  requestRevision: number;
  scannerId: string;
  sessionId: string;
  staffId: string;
  actionId: string;
  admissionOperationKey: string;
  actorDigest: string;
  proofId: string;
  expiresAt: number;
  usedAt: number | null;
}
export function deskSkipOf(db: D1Database, actor: ScanActor, id: string) {
  return first<DeskSkip>(
    db,
    `SELECT x.id,x.case_id AS caseId,x.pass_id AS passId,x.request_id AS requestId,x.relationship_id AS relationshipId,
    x.relationship_generation AS relationshipGeneration,x.policy_epoch AS policyEpoch,x.check_revision AS checkRevision,x.request_revision AS requestRevision,
    x.scanner_id AS scannerId,x.session_id AS sessionId,x.staff_id AS staffId,x.action_id AS actionId,
    x.admission_operation_key AS admissionOperationKey,x.expires_at AS expiresAt,x.used_at AS usedAt,
    c.actor_digest AS actorDigest,c.proof_id AS proofId
    FROM profile_check_exceptions x JOIN profile_desk_cases c ON c.org_id=x.org_id AND c.mode=x.mode AND c.pass_id=x.pass_id AND c.id=x.case_id
    WHERE x.org_id=? AND x.mode=? AND x.id=?`,
    [actor.orgId, actor.mode, id],
  );
}
export function deskSkipCheck(row: Review, skip: DeskSkip, now: number, stop?: StopScope) {
  const base = tenantCheck(
    'lineage',
    `EXISTS(SELECT 1 FROM profile_check_exceptions x
    JOIN profile_desk_cases c ON c.org_id={org} AND c.mode={mode} AND c.pass_id=x.pass_id AND c.id=x.case_id AND c.state='resolved'
    JOIN profile_desk_proofs proof ON proof.org_id={org} AND proof.mode={mode} AND proof.pass_id=c.pass_id AND proof.id=c.proof_id
    JOIN profile_desk_challenges challenge ON challenge.org_id={org} AND challenge.mode={mode} AND challenge.id=proof.challenge_id AND challenge.cancelled_at IS NULL
    JOIN profile_desk_permissions permission ON permission.org_id={org} AND permission.mode={mode} AND permission.staff_id=c.staff_id
    JOIN profile_relationships r ON r.org_id={org} AND r.mode={mode} AND r.pass_id=x.pass_id AND r.id=x.relationship_id AND r.relationship_generation=x.relationship_generation AND r.ended_at IS NULL
    JOIN subject_links l ON l.org_id={org} AND l.mode={mode} AND l.id=r.subject_link_id AND l.ended_at IS NULL
    JOIN credential_subjects subject ON subject.org_id={org} AND subject.mode={mode} AND subject.id=l.subject_id AND subject.status='active'
    JOIN test_people person ON person.org_id={org} AND person.mode={mode} AND person.id=l.test_person_id AND person.status='active'
    JOIN users u ON u.id=person.user_id AND u.status='active'
    JOIN sessions s ON s.id_hash=proof.session_id_hash AND s.user_id=u.id AND s.revoked_at IS NULL
    JOIN profile_requests q ON q.org_id={org} AND q.mode={mode} AND q.pass_id=x.pass_id AND q.id=x.request_id
    JOIN pass_profile_policies policy ON policy.org_id={org} AND policy.mode={mode} AND policy.pass_id=q.pass_id AND policy.id=q.pass_policy_id
    JOIN profile_sharing_policies approved ON approved.org_id={org} AND approved.mode={mode} AND approved.policy_id=policy.policy_id AND approved.version=policy.policy_version AND approved.terms_json=policy.terms_json AND approved.retired_at IS NULL
    LEFT JOIN profile_checks checkrow ON checkrow.org_id={org} AND checkrow.mode={mode} AND checkrow.subject_id=r.subject_id
      AND checkrow.family_id=policy.family_id AND checkrow.recipient_id=json_extract(policy.terms_json,'$.recipientId') AND checkrow.action=policy.action
    JOIN pass_profile_policy_epochs epoch ON epoch.org_id={org} AND epoch.mode={mode} AND epoch.pass_id=x.pass_id
    JOIN passes pass ON pass.org_id={org} AND pass.mode={mode} AND pass.id=x.pass_id
    WHERE x.org_id={org} AND x.mode={mode} AND json_array(
      x.id,x.pass_id,x.request_id,x.used_at,x.expires_at>?,x.relationship_id,x.relationship_generation,
      x.check_revision=COALESCE(checkrow.revision,0),COALESCE(checkrow.suppressed,0),x.policy_epoch=epoch.epoch,
      x.request_revision=q.revision,x.request_revision=proof.request_revision,policy.required,
      json_extract(policy.terms_json,'$.deskSkip.allowed'),
      x.expires_at<=json_extract(policy.terms_json,'$.deskSkip.notAfter'),
      x.expires_at<=x.created_at+1000*json_extract(policy.terms_json,'$.deskSkip.maxDurationSeconds'),
      x.scanner_id,x.session_id,x.staff_id,x.action_id,x.admission_operation_key,c.actor_digest,
      permission.may_open,permission.may_skip,permission.revision=challenge.permission_revision,
      pass.owner_generation=proof.owner_generation,pass.credential_generation=proof.credential_generation,
      pass.lifecycle_generation=proof.lifecycle_generation,pass.status,pass.deleted_at,pass.removed_at,pass.test_data_quarantined,
      NOT EXISTS(SELECT 1 FROM pass_credential_transfers transfer WHERE transfer.pass_id=pass.id AND transfer.state='pending'),policy.terms_json,
      proof.profile_revision=person.profile_revision,proof.recovery_epoch=person.recovery_epoch,proof.access_revision=u.access_revision,
      s.client,s.amr,s.scope_org_id,s.auth_time>=?,s.auth_time<=?,s.expires_at>?,s.idle_expires_at>?,
      EXISTS(SELECT 1 FROM auth_identities ai WHERE ai.user_id=u.id AND ai.provider='pocketid' AND ai.created_at<=s.created_at)
    ) = json_array(?,?,?,NULL,1,?,CAST(? AS INTEGER),1,${stop ? 0 : 1},1,1,1,1,1,1,1,?,?,?,?,?,?,1,1,1,1,1,1,'active',NULL,NULL,0,1,?,1,1,1,'web','oidc',NULL,1,1,1,1,1))`,
    [
      now,
      now - STEP_UP_SECONDS * 1000,
      now,
      now,
      now,
      skip.id,
      row.passId,
      row.requestId,
      row.relationshipId,
      row.relationshipGeneration,
      skip.scannerId,
      skip.sessionId,
      skip.staffId,
      skip.actionId,
      skip.admissionOperationKey,
      skip.actorDigest,
      row.terms,
    ],
  );
  if (!stop) return base;
  const bounded = stopCaseCheck(stop, now);
  return {
    reason: 'lineage' as const,
    ok: (b: Parameters<typeof base.ok>[0], scope: Parameters<typeof base.ok>[1]) =>
      stop.caseId === skip.caseId ? `(${base.ok(b, scope)}) AND (${bounded.ok(b, scope)})` : '0',
  };
}
