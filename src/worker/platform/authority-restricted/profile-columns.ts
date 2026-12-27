import type { RestrictedEntries } from './types.ts';

export const profileOnlyColumns: NonNullable<RestrictedEntries['onlyColumns']> = {
  'org_mode.profile.sample': { test_people: ['profile_revision'] },
  'org_mode.job.profile.refresh': {
    profile_view_outbox: [
      'closed',
      'generation',
      'acknowledged',
      'acknowledged_at',
      'applied_revision',
    ],
  },
  'platform.job.profile.retention': {
    profile_access_events: [],
    profile_review_attempts: [],
    profile_desk_proofs: [],
    profile_decisions: [],
    profile_desk_challenges: [],
    shared_sun_claims: [],
  },
  'org_mode.scan.profile_referral_exchange': {
    profile_help_referrals: ['state', 'exchange_key', 'help_id', 'consumed_at', 'needs_level'],
  },
  'org_mode.scan.profile_referral_cancel': { profile_help_referrals: ['state'] },
  'org_mode.scan.profile_reset_cancel': {
    profile_reset_invitations: ['state'],
    profile_reset_targets: ['state'],
  },
  'org_mode.job.profile.card_expiry': {
    profile_card_details: ['ended_at', 'kek_version', 'iv', 'wrapped_dek', 'ciphertext'],
  },
  'org_mode.scan.card_save': {
    profile_override_approvals: ['state', 'used_at'],
    profile_desk_cases: ['state', 'revision'],
    profile_desk_presentations: ['consumed_at'],
    scan_presentations: ['state', 'consumed_at'],
  },
  'org_mode.scan.card_view': {
    profile_override_approvals: ['state', 'used_at'],
    profile_desk_cases: ['state', 'revision'],
    profile_desk_presentations: ['consumed_at'],
    scan_presentations: ['state', 'consumed_at'],
  },
  'org_mode.scan.card_outcome': { profile_card_views: ['outcome', 'outcome_key'] },
  'org_mode.scan.profile_reset_outcome': {
    profile_reset_views: ['outcome', 'outcome_key', 'recorded_at'],
  },
  'org_mode.profile.reset_decision': { profile_reset_invitations: ['state'] },
  'org_mode.scan.profile_desk_reset': {
    profile_override_approvals: ['state', 'used_at'],
    profile_desk_cases: ['state', 'revision'],
    profile_desk_presentations: ['consumed_at'],
  },
  'org_mode.scan.profile_desk_skip': {
    profile_override_approvals: ['state', 'used_at'],
    profile_desk_cases: ['state', 'revision'],
    profile_desk_presentations: ['consumed_at'],
  },
  'org_mode.scan.passage_deliver': {
    passage_commands: ['state', 'dispatched_at', 'finished_at'],
  },
  'org_mode.scan.passage_finish': { passage_commands: ['state', 'finished_at'] },
  'org_mode.scan.unit_close': {
    admission_allocations: ['state', 'close_digest', 'closed_at', 'spent'],
  },
  'org_mode.carrier.replace': { carrier_handoffs: ['used_at'] },
  'org_mode.scan.profile_desk_permissions': {
    profile_desk_permissions: ['may_open', 'may_reset', 'may_skip', 'may_card', 'revision'],
  },
  'org_mode.scan.profile_desk_open': {
    profile_override_approvals: [
      'state',
      'case_id',
      'presentation_id',
      'manager_permission_revision',
      'manager_actions',
    ],
    profile_desk_proofs: ['consumed_at'],
    scan_presentations: ['state', 'consumed_at'],
  },
  'org_mode.scan.profile_desk_cancel': {
    profile_desk_challenges: ['cancelled_at', 'cancel_key'],
    profile_desk_cases: ['state', 'revision'],
    profile_desk_presentations: ['consumed_at'],
  },
  'org_mode.scan.presentation_cancel': {
    scan_presentations: ['state', 'consumed_at'],
    shared_sun_verdicts: ['state', 'consumed_at'],
  },
  'org_mode.profile.party_revoke': { admission_preselections: ['revoked_at'] },
  'org_mode.scan.profile_outcome': {
    profile_viewer_receipts: ['outcome', 'outcome_key', 'recorded_at'],
    profile_review_attempts: ['state'],
  },
  'org_mode.scan.check_in': {
    shared_sun_verdicts: ['state', 'consumed_at'],
    scan_presentations: ['state', 'consumed_at'],
    admission_preselections: ['consumed_by'],
    profile_card_views: ['used_at'],
    profile_reset_views: ['consumed_at'],
    profile_reset_invitations: ['state'],
    profile_reset_targets: ['state'],
    profile_check_exceptions: ['used_at'],
    profile_review_attempts: ['state'],
    profile_requests: ['state', 'revision'],
  },
  'org_mode.profile.decision': {
    profile_requests: ['state', 'revision'],
    profile_checks: ['suppressed', 'required_lock', 'revision', 'updated_at'],
  },
  'platform.carrier.prove_claim': {
    shared_sun_claims: ['state', 'evidence_digest', 'counter', 'proved_at'],
  },
  'platform.carrier.activate_claim': {
    shared_sun_claims: ['state', 'assignment_id', 'handle_id'],
  },
  'platform.carrier.loss': { shared_sun_media: ['state', 'lost_at'] },
  'org_mode.carrier.unlink': { shared_sun_handles: ['ended_at'] },
  'org_mode.carrier.claim': { carrier_handoffs: ['used_at'] },
  'org_mode.profile.accept_delegation': {
    person_delegations: ['accepted_at', 'delegate_user_id', 'revision'],
  },
  'org_mode.profile.revoke_delegation': { person_delegations: ['revoked_at', 'revision'] },
  'org_mode.profile.claim': { beneficiary_invites: ['used_at'] },
};
