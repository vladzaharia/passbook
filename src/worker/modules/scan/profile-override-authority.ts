import { epochIs } from '../../platform/authority-checks.ts';
import { tenantCheck } from '../../platform/authority-cond.ts';
import type { ScanActor } from './actor.ts';
import { badgePassVisibleCheck } from './repo-badge-reads.ts';
import type { ProfileOverrideAuthority } from './repo-profile-override.ts';
import { matchingRetap } from './repo-profile-retap.ts';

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
      JOIN profile_checks checkrow ON checkrow.org_id={org} AND checkrow.mode={mode} AND checkrow.subject_id=relationship.subject_id AND checkrow.family_id=policy.family_id AND checkrow.action=policy.action AND checkrow.recipient_id=json_extract(policy.terms_json,'$.recipientId')
      JOIN passes pass ON pass.id=v.pass_id AND pass.org_id={org} AND pass.mode={mode}
      JOIN pass_profile_policy_epochs epoch ON epoch.pass_id=v.pass_id AND epoch.org_id={org} AND epoch.mode={mode}
      JOIN profile_desk_permissions requester ON requester.org_id={org} AND requester.mode={mode} AND requester.staff_id=v.requester_staff_id
      JOIN scan_staff staff ON staff.id=o.approver_staff_id AND staff.org_id={org}
      JOIN scan_staff_badges badge ON badge.id=o.approver_badge_id AND badge.org_id={org} AND badge.mode={mode}
      JOIN profile_desk_permissions permission ON permission.org_id={org} AND permission.mode={mode} AND permission.staff_id=staff.id
      WHERE v.org_id={org} AND v.mode={mode} AND MIN(v.expires_at,attempt.expires_at,o.grant_expires_at,o.expires_at)>?
        AND attempt.state IN ('waiting','closed') AND attempt.source_kind=v.source_kind AND attempt.source_id IS v.source_id
        AND request.revision=v.request_revision AND request.relationship_id=v.relationship_id AND request.relationship_generation=v.relationship_generation
        AND checkrow.revision=v.check_revision AND checkrow.suppressed=1 AND relationship.relationship_generation=v.relationship_generation AND relationship.ended_at IS NULL
        AND epoch.epoch=v.policy_epoch AND pass.owner_generation=v.owner_generation AND pass.credential_generation=v.credential_generation AND pass.lifecycle_generation=v.lifecycle_generation AND pass.deleted_at IS NULL
        AND requester.may_open=1 AND requester.revision=v.permission_revision AND staff.id<>v.requester_staff_id
        AND staff.role='manager' AND staff.disabled_at IS NULL AND staff.auth_epoch=o.approver_auth_epoch
        AND badge.staff_id=staff.id AND badge.pass_id=o.approver_pass_id AND badge.ended_at IS NULL AND permission.may_open=1
        AND o.state='granted' AND o.pin_kind='personal'
        AND json_array(o.id,o.approver_staff_id,o.approver_auth_epoch,o.approver_badge_id,o.approver_pass_id,
          o.approver_credential_gen,o.approver_lifecycle_gen,o.config_revision,permission.revision,v.state,v.case_id)=?)`,
      [now, facts],
    ),
  ];
}
