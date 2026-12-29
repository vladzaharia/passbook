import { exactlyOne, rowIs } from '../../platform/authority-checks.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import type { ScanActor } from '../scan/actor.ts';
import { scanRead, scanReadAuthority } from '../scan/repo-read-authority.ts';
import type { KioskManagerProof } from './profile-manager-proof.ts';

export async function kioskAttemptAction(
  ctx: ServiceContext,
  actor: ScanActor,
  proof: KioskManagerProof,
  attemptId: string,
  guestDigest: string,
) {
  const now = ctx.clock.now();
  const auth = scanReadAuthority(actor, {
    now,
    extraChecks: [
      ...proof.bindingChecks,
      rowIs('scanners', proof.device.scannerId, { paused_at: null }, 'config'),
      exactlyOne(
        'profile_desk_permissions',
        { staff_id: proof.device.staffId, may_open: 1 },
        undefined,
        'staff',
      ),
    ],
  });
  return scanRead(
    ctx.env.DB,
    auth,
    `SELECT attempt.action_id AS actionId, attempt.pass_id AS passId, attempt.request_id AS requestId, attempt.relationship_id AS relationshipId, attempt.relationship_generation AS relationshipGeneration, attempt.operation_key AS operationKey, attempt.expires_at AS expiresAt, attempt.state AS state FROM ${auth.rows} profile_review_attempts attempt
    JOIN profile_requests request ON request.org_id=attempt.org_id AND request.mode=attempt.mode AND request.pass_id=attempt.pass_id AND request.id=attempt.request_id
    JOIN pass_profile_policies policy ON policy.org_id=request.org_id AND policy.mode=request.mode AND policy.pass_id=request.pass_id AND policy.id=request.pass_policy_id AND policy.required=1
    JOIN profile_relationships relationship ON relationship.org_id=attempt.org_id AND relationship.mode=attempt.mode AND relationship.pass_id=attempt.pass_id AND relationship.id=attempt.relationship_id
    LEFT JOIN profile_checks checkrow ON checkrow.org_id=attempt.org_id AND checkrow.mode=attempt.mode AND checkrow.subject_id=relationship.subject_id AND checkrow.family_id=policy.family_id AND checkrow.action=policy.action AND checkrow.recipient_id=json_extract(policy.terms_json,'$.recipientId')
    JOIN subject_links link ON link.id=relationship.subject_link_id AND link.org_id=attempt.org_id AND link.mode=attempt.mode AND link.ended_at IS NULL
    JOIN credential_subjects subject ON subject.id=relationship.subject_id AND subject.org_id=attempt.org_id AND subject.mode=attempt.mode AND subject.status='active'
    JOIN test_people person ON person.id=link.test_person_id AND person.org_id=attempt.org_id AND person.mode=attempt.mode AND person.status='active'
    JOIN users account ON account.id=person.user_id AND account.status='active'
    JOIN profile_sharing_policies approved ON approved.org_id=policy.org_id AND approved.mode=policy.mode AND approved.policy_id=policy.policy_id AND approved.version=policy.policy_version AND approved.terms_json=policy.terms_json AND approved.retired_at IS NULL
    JOIN passes pass ON pass.org_id=attempt.org_id AND pass.mode=attempt.mode AND pass.id=attempt.pass_id
    JOIN pass_profile_policy_epochs epoch ON epoch.org_id=attempt.org_id AND epoch.mode=attempt.mode AND epoch.pass_id=attempt.pass_id
    WHERE ${auth.present} AND ${auth.tenantOnce('attempt', 'profile_review_attempts')} AND attempt.id=? AND attempt.scanner_id=? AND attempt.session_id=?
      AND attempt.actor_digest=? AND attempt.expires_at>? AND relationship.ended_at IS NULL
      AND relationship.relationship_generation=attempt.relationship_generation AND request.relationship_id=attempt.relationship_id AND request.relationship_generation=attempt.relationship_generation
      AND pass.owner_generation=attempt.owner_generation AND pass.credential_generation=attempt.credential_generation AND pass.lifecycle_generation=attempt.lifecycle_generation
      AND NOT EXISTS(SELECT 1 FROM pass_credential_transfers transfer WHERE transfer.pass_id=pass.id AND transfer.state='pending')
      AND pass.profile_required=1 AND pass.status='active' AND pass.deleted_at IS NULL AND pass.removed_at IS NULL AND pass.test_data_quarantined=0 AND epoch.epoch=attempt.policy_epoch
      AND ((attempt.state='closed' AND EXISTS(SELECT 1 FROM profile_customer_stops stop WHERE stop.org_id=attempt.org_id AND stop.mode=attempt.mode AND stop.pass_id=attempt.pass_id AND stop.id=attempt.id AND stop.operation='decline' AND ((request.state IN ('upcoming','pending') AND request.revision=stop.request_revision+1) OR (request.state NOT IN ('upcoming','pending') AND request.revision=stop.request_revision))))
        OR (attempt.state='waiting' AND request.state IN ('declined','withdrawn') AND checkrow.suppressed=1))`,
    [attemptId, proof.device.scannerId, proof.device.sessionId, guestDigest, now],
  ).first<{
    actionId: string;
    passId: string;
    requestId: string;
    relationshipId: string;
    relationshipGeneration: number;
    operationKey: string;
    expiresAt: number;
    state: 'waiting' | 'closed';
  }>();
}
