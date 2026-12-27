import type { RestrictedEntries } from './types.ts';

export const profileRestricted: RestrictedEntries = {
  restricted: {
    test_people: ['org_mode.profile.enroll'],
    credential_subjects: ['org_mode.profile.claim'],
    subject_links: ['org_mode.profile.claim'],
    beneficiary_invites: ['org_mode.profile.invite', 'org_mode.profile.claim'],
    profile_relationships: ['org_mode.profile.claim'],
    profile_requests: ['org_mode.profile.claim'],
  },
  insertOnly: {
    test_people: ['org_mode.profile.enroll'],
    credential_subjects: ['org_mode.profile.claim'],
    subject_links: ['org_mode.profile.claim'],
    beneficiary_invites: ['org_mode.profile.invite'],
    profile_relationships: ['org_mode.profile.claim'],
    profile_requests: ['org_mode.profile.claim'],
  },
  onlyColumns: {
    'org_mode.profile.claim': { beneficiary_invites: ['used_at'] },
  },
};
