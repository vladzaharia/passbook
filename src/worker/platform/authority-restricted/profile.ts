import type { RestrictedEntries } from './types.ts';

export const profileRestricted: RestrictedEntries = {
  restricted: {
    carriers: ['org_mode.carrier.commission'],
    carrier_environments: ['org_mode.carrier.commission'],
    carrier_handoffs: ['org_mode.carrier.handoff', 'org_mode.carrier.claim'],
    carrier_assignments: ['org_mode.carrier.issue', 'org_mode.carrier.claim'],
    credential_bindings: ['org_mode.carrier.issue', 'org_mode.carrier.claim'],
    person_delegations: [
      'org_mode.profile.delegate',
      'org_mode.profile.accept_delegation',
      'org_mode.profile.revoke_delegation',
    ],
    test_people: ['org_mode.profile.enroll'],
    credential_subjects: ['org_mode.profile.claim'],
    subject_links: ['org_mode.profile.claim'],
    beneficiary_invites: ['org_mode.profile.invite', 'org_mode.profile.claim'],
    profile_relationships: ['org_mode.profile.claim'],
    profile_requests: ['org_mode.profile.claim', 'org_mode.pass.profile_policy_attach'],
  },
  insertOnly: {
    carriers: ['org_mode.carrier.commission'],
    carrier_environments: ['org_mode.carrier.commission'],
    carrier_handoffs: ['org_mode.carrier.handoff'],
    carrier_assignments: ['org_mode.carrier.issue', 'org_mode.carrier.claim'],
    credential_bindings: ['org_mode.carrier.issue', 'org_mode.carrier.claim'],
    person_delegations: ['org_mode.profile.delegate'],
    test_people: ['org_mode.profile.enroll'],
    credential_subjects: ['org_mode.profile.claim'],
    subject_links: ['org_mode.profile.claim'],
    beneficiary_invites: ['org_mode.profile.invite'],
    profile_relationships: ['org_mode.profile.claim'],
    profile_requests: ['org_mode.profile.claim', 'org_mode.pass.profile_policy_attach'],
  },
  onlyColumns: {
    'org_mode.carrier.claim': { carrier_handoffs: ['used_at'] },
    'org_mode.profile.accept_delegation': {
      person_delegations: ['accepted_at', 'delegate_user_id', 'revision'],
    },
    'org_mode.profile.revoke_delegation': { person_delegations: ['revoked_at', 'revision'] },
    'org_mode.profile.claim': { beneficiary_invites: ['used_at'] },
  },
};
