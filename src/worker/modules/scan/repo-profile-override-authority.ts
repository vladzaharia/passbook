import { epochIs } from '../../platform/authority-checks.ts';
import { tenantCheck } from '../../platform/authority-cond.ts';
import type { ScanActor } from './actor.ts';
import { badgePassVisibleCheck } from './repo-badge-reads.ts';
import type { ProfileOverrideAuthority } from './repo-profile-override.ts';
import { matchingRetap } from './repo-profile-retap.ts';
import { staffStopSql } from './repo-profile-staff-stop.ts';

/** Rechecks manager, badge, policy, beneficiary and held operation in one scoped check. */
export function profileManagerChecks(
  actor: ScanActor,
  manager: ProfileOverrideAuthority,
  now: number,
  caseId: string | null = null,
) {
  const facts = JSON.stringify([
    manager.overrideId,
    manager.managerId,
    manager.managerEpoch,
    manager.managerBadgeId,
    manager.badgePassId,
    manager.badgeCredentialGeneration,
    manager.badgeLifecycleGeneration,
    manager.configRevision,
    manager.managerPermissionRevision,
    caseId ? 'opened' : 'open',
    caseId,
  ]);
  return [
    ...(manager.sourceKind === 'local' ? [matchingRetap(manager.overrideId, now)] : []),
    epochIs('orgs', actor.orgId, 'config_revision', manager.configRevision, 'staff'),
    badgePassVisibleCheck(
      manager.badgePassId,
      manager.badgeCredentialGeneration,
      manager.badgeLifecycleGeneration,
    ),
    tenantCheck(
      'staff',
      `EXISTS(SELECT 1 FROM profile_override_approvals v
      JOIN scan_overrides o ON o.id=v.override_id AND o.org_id={org} AND o.mode={mode}
      JOIN profile_review_attempts attempt ON attempt.id=v.attempt_id AND attempt.org_id={org} AND attempt.mode={mode} AND attempt.pass_id=v.pass_id
      JOIN profile_requests request ON request.id=v.request_id AND request.org_id={org} AND request.mode={mode} AND request.pass_id=v.pass_id
      JOIN pass_profile_policies policy ON policy.id=request.pass_policy_id AND policy.org_id={org} AND policy.mode={mode} AND policy.pass_id=v.pass_id
      JOIN profile_relationships relationship ON relationship.id=v.relationship_id AND relationship.org_id={org} AND relationship.mode={mode} AND relationship.pass_id=v.pass_id
      LEFT JOIN profile_checks checkrow ON checkrow.org_id={org} AND checkrow.mode={mode} AND checkrow.subject_id=relationship.subject_id AND checkrow.family_id=policy.family_id AND checkrow.action=policy.action AND checkrow.recipient_id=json_extract(policy.terms_json,'$.recipientId')
      JOIN passes pass ON pass.id=v.pass_id AND pass.org_id={org} AND pass.mode={mode}
      JOIN pass_profile_policy_epochs epoch ON epoch.pass_id=v.pass_id AND epoch.org_id={org} AND epoch.mode={mode}
      JOIN profile_desk_permissions requester ON requester.org_id={org} AND requester.mode={mode} AND requester.staff_id=v.requester_staff_id
      JOIN scan_staff staff ON staff.id=o.approver_staff_id AND staff.org_id={org}
      JOIN scan_staff_badges badge ON badge.id=o.approver_badge_id AND badge.org_id={org} AND badge.mode={mode}
      JOIN profile_desk_permissions permission ON permission.org_id={org} AND permission.mode={mode} AND permission.staff_id=staff.id
      WHERE v.org_id={org} AND v.mode={mode} AND MIN(v.expires_at,attempt.expires_at,o.grant_expires_at,o.expires_at)>?
        AND json_array(attempt.state IN ('waiting','closed'),attempt.source_kind=v.source_kind,attempt.source_id IS v.source_id,
          request.revision=v.request_revision,request.relationship_id=v.relationship_id,request.relationship_generation=v.relationship_generation,
          COALESCE(checkrow.revision,0)=v.check_revision,(checkrow.suppressed=1 OR (COALESCE(checkrow.suppressed,0)=0 AND ${staffStopSql})),
          relationship.relationship_generation=v.relationship_generation,relationship.ended_at,
          epoch.epoch=v.policy_epoch,pass.owner_generation=v.owner_generation,pass.credential_generation=v.credential_generation,
          pass.lifecycle_generation=v.lifecycle_generation,pass.deleted_at,requester.may_open,requester.revision=v.permission_revision,
          staff.id<>v.requester_staff_id,staff.role,staff.disabled_at,staff.auth_epoch=o.approver_auth_epoch,
          badge.staff_id=staff.id,badge.pass_id=o.approver_pass_id,badge.ended_at,permission.may_open,o.state,o.pin_kind)
        =json_array(1,1,1,1,1,1,1,1,1,NULL,1,1,1,1,NULL,1,1,1,'manager',NULL,1,1,1,NULL,1,'granted','personal')
        AND json_array(o.id,o.approver_staff_id,o.approver_auth_epoch,o.approver_badge_id,o.approver_pass_id,
          o.approver_credential_gen,o.approver_lifecycle_gen,o.config_revision,permission.revision,v.state,v.case_id)=?)`,
      [now, now, facts],
    ),
  ];
}
