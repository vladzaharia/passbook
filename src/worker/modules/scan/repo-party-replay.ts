import type { ServiceContext } from '../../platform/service-context.ts';
import type { ScanActor } from './actor.ts';
import { profileActorDigest } from './profile-scanner.ts';
import type { Approval } from './repo-party-admission.ts';
import { scanRead, scanReadAuthority } from './repo-read-authority.ts';

/** A replay is a private receipt, not renewed authority to use a changed party. */
export async function currentPartyReceipt(
  ctx: ServiceContext,
  actor: ScanActor,
  member: Approval,
  guests: Approval[],
  operationKey: string,
  receiptId: string,
  continuation?: string,
) {
  const now = ctx.clock.now();
  const guard = scanReadAuthority(actor, { now });
  const extra = {
    ctes: `party_members AS MATERIALIZED (
      SELECT count(*) AS n FROM admission_preselections a
      JOIN passes p ON p.id=a.pass_id AND p.org_id=a.org_id AND p.mode=a.mode
        AND p.status='active' AND p.deleted_at IS NULL AND p.removed_at IS NULL AND p.test_data_quarantined=0
        AND p.owner_generation=a.owner_generation AND p.credential_generation=a.credential_generation
        AND p.lifecycle_generation=a.lifecycle_generation AND (a.role='member' OR p.profile_required=0)
      JOIN profile_relationships r ON r.id=a.relationship_id AND r.pass_id=p.id AND r.org_id=a.org_id AND r.mode=a.mode
        AND r.relationship_generation=a.relationship_generation AND r.ended_at IS NULL
      JOIN subject_links l ON l.org_id=a.org_id AND l.mode=a.mode AND l.id=r.subject_link_id
        AND l.subject_id=r.subject_id AND l.ended_at IS NULL
      JOIN credential_subjects subject ON subject.org_id=a.org_id AND subject.mode=a.mode AND subject.id=l.subject_id AND subject.status='active'
      JOIN test_people person ON person.org_id=a.org_id AND person.id=l.test_person_id AND person.status='active'
        AND person.profile_revision=a.profile_revision AND person.recovery_epoch=a.recovery_epoch
      JOIN users u ON u.id=a.user_id AND u.id=person.user_id AND u.status='active' AND u.access_revision=a.user_access_revision
      JOIN sessions session ON session.id_hash=a.session_id_hash AND session.user_id=u.id
        AND session.revoked_at IS NULL AND session.amr='oidc' AND session.client='web' AND session.scope_org_id IS NULL
        AND session.expires_at>? AND session.idle_expires_at>?
      JOIN scanners scanner ON scanner.org_id=a.org_id AND scanner.mode=a.mode AND scanner.id=a.scanner_id
        AND scanner.config_epoch=a.scanner_generation
      JOIN scanning_sessions site ON site.org_id=a.org_id AND site.mode=a.mode AND site.id=a.session_id
        AND site.status='active' AND site.config_epoch=a.session_generation
      JOIN scan_events event ON event.org_id=a.org_id AND event.mode=a.mode AND event.id=a.scope_id
        AND event.config_epoch=a.event_generation AND event.archived_at IS NULL AND event.opens_at<=? AND event.closes_at>?
      JOIN admission_party_lines line ON line.org_id=a.org_id AND line.mode=a.mode
        AND line.scope_id=a.scope_id AND line.party_id=a.consumed_by AND line.approval_id=a.id
      WHERE a.org_id=? AND a.mode=? AND a.scope_id=? AND a.consumed_by=? AND a.revoked_at IS NULL
        AND a.id IN (SELECT value FROM json_each(?))
        AND EXISTS(SELECT 1 FROM auth_identities identity WHERE identity.user_id=u.id
          AND identity.provider='pocketid' AND identity.created_at<=session.created_at)
        AND NOT EXISTS(SELECT 1 FROM pass_credential_transfers transfer WHERE transfer.pass_id=p.id AND transfer.state='pending')
    ), sponsor_review AS MATERIALIZED (
      SELECT attempt.id, attempt.action_id FROM profile_review_attempts attempt
      JOIN passes p ON p.org_id=attempt.org_id AND p.mode=attempt.mode AND p.id=attempt.pass_id
      JOIN profile_viewer_receipts receipt ON receipt.org_id=p.org_id AND receipt.mode=p.mode AND receipt.pass_id=p.id
        AND receipt.attempt_id=attempt.id AND receipt.outcome='matched' AND receipt.actor_digest=?
      JOIN profile_requests request ON request.org_id=p.org_id AND request.mode=p.mode AND request.id=attempt.request_id AND request.pass_id=p.id
      JOIN profile_relationships r ON r.id=request.relationship_id AND r.pass_id=p.id AND r.ended_at IS NULL
        AND r.relationship_generation=request.relationship_generation
      JOIN subject_links l ON l.id=r.subject_link_id AND l.subject_id=r.subject_id AND l.ended_at IS NULL
      JOIN test_people person ON person.id=l.test_person_id AND person.org_id=p.org_id AND person.status='active'
      JOIN users u ON u.id=person.user_id AND u.status='active'
      JOIN profile_decisions decision ON decision.org_id=p.org_id AND decision.mode=p.mode
        AND decision.id=receipt.decision_id AND decision.request_id=request.id AND decision.operation='accept'
        AND decision.request_revision=receipt.request_revision
      JOIN profile_view_outbox dest ON dest.id=decision.id AND dest.org_id=p.org_id AND dest.mode=p.mode
        AND dest.pass_id=p.id AND dest.request_id=request.id AND dest.relationship_id=r.id AND dest.expires_at>?
      JOIN sessions decisionSession ON decisionSession.id_hash=decision.session_id_hash
        AND decisionSession.user_id=decision.actor_user_id AND decisionSession.revoked_at IS NULL
        AND decisionSession.client='web' AND decisionSession.amr='oidc' AND decisionSession.scope_org_id IS NULL
        AND decisionSession.expires_at>? AND decisionSession.idle_expires_at>?
      JOIN pass_profile_policies pin ON pin.org_id=p.org_id AND pin.mode=p.mode AND pin.pass_id=p.id AND pin.id=request.pass_policy_id
      JOIN profile_sharing_policies policy ON policy.org_id=pin.org_id AND policy.mode=pin.mode
        AND policy.policy_id=pin.policy_id AND policy.version=pin.policy_version AND policy.retired_at IS NULL
      JOIN pass_profile_policy_epochs epoch ON epoch.org_id=p.org_id AND epoch.mode=p.mode
        AND epoch.pass_id=p.id AND epoch.epoch=attempt.policy_epoch
      JOIN profile_checks checkrow ON checkrow.org_id=p.org_id AND checkrow.mode=p.mode
        AND checkrow.subject_id=r.subject_id AND checkrow.family_id=pin.family_id
        AND checkrow.recipient_id=json_extract(pin.terms_json,'$.recipientId') AND checkrow.action=pin.action
        AND checkrow.revision>=receipt.check_revision
      WHERE attempt.org_id=? AND attempt.mode=? AND attempt.pass_id=? AND attempt.id=? AND attempt.state='used'
        AND attempt.scanner_id=? AND attempt.session_id=? AND attempt.operation_key=? AND attempt.source_action_id='check_in'
        AND attempt.actor_digest=receipt.actor_digest AND attempt.relationship_id=r.id
        AND attempt.relationship_generation=r.relationship_generation
        AND receipt.profile_revision=person.profile_revision AND receipt.recovery_epoch=person.recovery_epoch
        AND receipt.user_access_revision=u.access_revision AND attempt.owner_generation=p.owner_generation
        AND attempt.credential_generation=p.credential_generation AND attempt.lifecycle_generation=p.lifecycle_generation
        AND (decision.delegation_id IS NULL OR EXISTS(SELECT 1 FROM person_delegations authority
          JOIN users delegate ON delegate.id=authority.delegate_user_id AND delegate.status='active'
          WHERE authority.id=decision.delegation_id AND authority.org_id=p.org_id AND authority.mode=p.mode
            AND authority.pass_id=p.id AND authority.request_id=request.id AND authority.action='accept'
            AND authority.delegate_user_id=decision.actor_user_id AND authority.revoked_at IS NULL
            AND authority.accepted_at<=decision.created_at AND authority.expires_at>?))
        AND ((request.state='approved' AND request.revision=receipt.request_revision AND dest.closed=0
            AND dest.desired_revision=person.profile_revision)
          OR (request.state='used' AND request.revision=receipt.request_revision+1 AND dest.closed=1))
    )`,
    params: [
      now,
      now,
      now,
      now,
      actor.orgId,
      actor.mode,
      member.scopeId,
      receiptId,
      JSON.stringify([member.id, ...guests.map((guest) => guest.id)]),
      await profileActorDigest(actor),
      now,
      now,
      now,
      actor.orgId,
      actor.mode,
      member.passId,
      continuation ?? null,
      actor.scanner?.id ?? null,
      actor.scanningSession?.id ?? null,
      operationKey,
      now,
    ],
  };
  const result = await scanRead(
    ctx.env.DB,
    guard,
    `SELECT 1 AS ok FROM ${guard.rows} admission_parties party
      JOIN scans scan ON scan.id=party.id AND scan.org_id=party.org_id AND scan.mode=party.mode
        AND scan.state='done' AND scan.outcome='ok' AND scan.scanner_id=? AND scan.session_id=? AND scan.staff_id=?
        AND scan.action_kind='check_in'
      JOIN passes sponsor ON sponsor.id=scan.pass_id AND sponsor.org_id=party.org_id AND sponsor.mode=party.mode
      CROSS JOIN party_members members
      WHERE ${guard.present} AND ${guard.tenantOnce('party', 'admission_parties')} AND party.id=?
        AND party.preselection_id=? AND party.operation_key=? AND members.n=?
        AND (sponsor.profile_required=0 OR EXISTS(SELECT 1 FROM sponsor_review WHERE action_id=scan.action_id))`,
    [
      actor.scanner?.id ?? null,
      actor.scanningSession?.id ?? null,
      actor.staff?.id ?? null,
      receiptId,
      member.id,
      operationKey,
      guests.length + 1,
    ],
    extra,
  ).first<{ ok: number }>();
  return result?.ok === 1;
}
