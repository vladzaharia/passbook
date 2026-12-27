import type { TableScope } from './authority-tables.ts';

export const PROFILE_TABLES: Readonly<Record<string, TableScope>> = {
  test_people: { org: 'org_id', mode: 'mode' },
  credential_subjects: { org: 'org_id', mode: 'mode' },
  subject_links: { org: 'org_id', mode: 'mode' },
  profile_relationships: { org: 'org_id', mode: 'mode', pass: 'pass_id' },
  person_delegations: { org: 'org_id', mode: 'mode', pass: 'pass_id' },
  beneficiary_invites: { org: 'org_id', mode: 'mode', pass: 'pass_id' },
  profile_sharing_policies: { org: 'org_id', mode: 'mode' },
  pass_profile_policies: { org: 'org_id', mode: 'mode', pass: 'pass_id' },
  shared_sun_media: { org: null, platform: { rows: true, columns: ['state'] } },
  shared_sun_assignments: { org: null, platform: { rows: true, columns: [] } },
  shared_sun_components: { org: null, platform: { rows: true, columns: [] } },
  shared_sun_handles: { org: 'org_id', mode: 'mode', pass: 'pass_id' },
  carriers: { org: 'org_id', mode: 'mode' },
  carrier_environments: { org: 'org_id', mode: 'mode' },
  carrier_handoffs: { org: 'org_id', mode: 'mode', pass: 'pass_id' },
  carrier_assignments: { org: 'org_id', mode: 'mode' },
  credential_bindings: { org: 'org_id', mode: 'mode', pass: 'pass_id' },
  profile_requests: { org: 'org_id', mode: 'mode', pass: 'pass_id' },
};
