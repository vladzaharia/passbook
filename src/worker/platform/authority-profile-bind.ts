import { bindPreselection } from './authority-admission.ts';
import { bindCardControl } from './authority-card-control.ts';
import { AuthorityError } from './authority-error.ts';
import type { Principal } from './authority-principal.ts';

const denied = () =>
  new AuthorityError('GRANT_BAD_PRINCIPAL', 'The personal grant must match its pass and purpose.');

export function profileUpdateAllowed(verb: string, table: string) {
  return (
    verb === 'updating' &&
    [
      'admission_preselections',
      'test_people',
      'beneficiary_invites',
      'person_delegations',
      'carrier_handoffs',
      'profile_requests',
      'profile_checks',
      'profile_reset_invitations',
    ].includes(table)
  );
}

/** Constrain every profile write to the authenticated pass and the one account. */
export function profileBind(
  p: Principal,
  table: string,
  named: Record<string, unknown>,
  verb: string | null,
) {
  if (p.kind !== 'profile') return;
  if (verb && !profileUpdateAllowed(verb, table)) throw denied();
  if (table === 'carrier_holder_actions' || table === 'shared_sun_holder_actions')
    return bindCardControl(p, named, verb, table);
  if (p.admission) return bindPreselection(p, table, named, verb);
  if (p.existingRelationship) {
    const rel = p.existingRelationship;
    if (
      table === 'test_people' &&
      verb === 'updating' &&
      p.mode === 'test' &&
      named.id === rel.profileId &&
      named.user_id === p.userId &&
      named.status === 'active' &&
      Number.isSafeInteger(named.profile_revision) &&
      Number.isSafeInteger(named.recovery_epoch)
    )
      return;
    if (
      table === 'profile_checks' &&
      named.subject_id === rel.subjectId &&
      named.family_id === rel.familyId &&
      named.recipient_id === rel.recipientId &&
      named.action === rel.action
    )
      return;
    if (named.pass_id !== p.passId) throw denied();
    if (
      table === 'profile_decisions' &&
      (named.session_id_hash !== p.sessionIdHash ||
        named.actor_user_id !== p.userId ||
        (named.delegation_id ?? null) !== (rel.decisionFor?.id ?? null) ||
        (named.beneficiary_user_id ?? null) !== (rel.decisionFor?.beneficiaryUserId ?? null) ||
        (rel.decisionFor &&
          (named.operation !== rel.decisionFor.operation || named.return_attempt != null)))
    )
      throw denied();
    if (
      table === 'profile_desk_proofs' &&
      !verb &&
      named.request_id === rel.requestId &&
      named.challenge_id === rel.deskChallengeId &&
      named.actor_user_id === p.userId &&
      named.session_id_hash === p.sessionIdHash
    )
      return;
    if (
      table === 'profile_reset_invitations' &&
      verb &&
      named.id === rel.resetInvitationId &&
      named.request_id === rel.requestId
    )
      return;
    if (
      table === 'profile_reset_approvals' &&
      !verb &&
      named.request_id === rel.requestId &&
      named.invitation_id === rel.resetInvitationId &&
      named.actor_user_id === p.userId &&
      named.session_id_hash === p.sessionIdHash
    )
      return;
    if (
      table === 'profile_reset_fields' &&
      !verb &&
      named.request_id === rel.requestId &&
      named.invitation_id === rel.resetInvitationId
    )
      return;
    if (table === 'profile_requests' && verb && named.id === rel.requestId) return;
    if (
      ['profile_decisions', 'profile_grant_fields'].includes(table) &&
      named.request_id === rel.requestId
    )
      return;
    throw denied();
  }
  if (
    table === 'carrier_handoffs' &&
    (!verb || named.id !== p.carrier?.handoffId || named.pass_id !== p.passId)
  )
    throw denied();
  if (
    table === 'carrier_assignments' &&
    (!p.carrier ||
      named.id !== p.carrier.assignmentId ||
      named.handoff_id !== p.carrier.handoffId ||
      named.carrier_id !== p.carrier.id ||
      named.test_person_id !== p.identity?.profileId ||
      named.kind !== 'registered')
  )
    throw denied();
  if (
    table === 'credential_bindings' &&
    (!p.carrier ||
      named.id !== p.carrier.bindingId ||
      named.assignment_id !== p.carrier.assignmentId ||
      named.credential_id !== p.carrier.credentialId ||
      named.carrier_id !== p.carrier.id ||
      named.pass_id !== p.passId ||
      named.subject_id !== p.identity?.subjectId)
  )
    throw denied();
  if (table === 'person_delegations') {
    if (
      !p.delegation ||
      named.id !== p.delegation.id ||
      named.pass_id !== p.passId ||
      named.relationship_id !== p.delegation.relationshipId ||
      named.request_id !== p.delegation.requestId
    )
      throw denied();
  }
  if (table === 'credential_subjects' && named.id !== p.identity?.subjectId) throw denied();
  if (
    table === 'subject_links' &&
    (named.id !== p.identity?.linkId ||
      named.subject_id !== p.identity?.subjectId ||
      named[p.mode === 'live' ? 'person_id' : 'test_person_id'] !== p.identity?.profileId)
  )
    throw denied();
  if (
    table === 'profile_relationships' &&
    (named.id !== p.identity?.relationshipId ||
      named.subject_id !== p.identity?.subjectId ||
      named.subject_link_id !== p.identity?.linkId)
  )
    throw denied();
  // A request copies the pass from its pinned policy. Its composite FK also fixes the pass via the relationship.
  if (table === 'profile_requests' && named.relationship_id !== p.identity?.relationshipId)
    throw denied();
  if (table === 'test_people' && named.user_id !== p.userId) throw denied();
  if (
    table === 'profile_relationships' ||
    table === 'beneficiary_invites' ||
    (table === 'profile_requests' && named.pass_id !== undefined)
  ) {
    if (named.pass_id !== p.passId) throw denied();
  }
  if (
    table === 'profile_relationships' &&
    (named.beneficiary_slot !== (p.invitation?.slot ?? 'self') ||
      named.owner_generation !== p.ownerGeneration)
  )
    throw denied();
  if (
    table === 'beneficiary_invites' &&
    (verb ? named.id !== p.invitation?.id : named.issuer_user_id !== p.userId)
  )
    throw denied();
}
