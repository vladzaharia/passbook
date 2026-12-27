import { hex, IDS } from './example-world.ts';

const policy = {
  policyId: 'rink-entry',
  version: 1,
  familyId: 'rink-check-in',
  recipientId: IDS.org,
  recipient: 'Northwind Ice Arena',
  audienceId: 'front-desk',
  audience: 'Front desk',
  action: 'check_in',
  beneficiary: 'pass_beneficiary',
  assurance: 'self',
  use: 'once',
  channel: 'staff_view',
  durationSeconds: 300,
  history: 'none',
  retention: 'Until checkout',
  updates: 'reauthorize',
  alternative: 'Show ID at the desk',
  allowedAskAt: ['when_added', 'first_scan'],
  purpose: 'day_pass_eligibility',
  outputs: ['full_name'],
  allowedRequired: [true],
};
const scope = {
  orgId: IDS.org,
  mode: 'test',
  audience: 'main-entrance',
  profile: 'basic',
  epoch: 1,
};
const validity = { validFrom: 1_795_996_800_000, validUntil: 1_796_083_200_000 };
const keys = ['record', 'catalog', 'snapshot'].map((purpose, kid) => ({
  purpose,
  kid,
  ...validity,
  retireAfter: validity.validUntil + 86_400_000,
}));
// Structural examples only. No signing material is installed in the examples.
const trust = { scope, keys: keys.map((key) => ({ ...key, signerRef: `test-${key.purpose}-1` })) };
const catalog = {
  scope,
  version: 1,
  ...validity,
  products: [
    {
      product: 1,
      resource: 'public-skating',
      purpose: 'eligibility',
      action: 'check_in',
      rosterRequired: true,
      risk: 'staffed',
      minimumProof: 'record',
      ...validity,
    },
  ],
};
const snapshot = {
  scope,
  keys,
  issuedAt: validity.validFrom,
  expiresAt: validity.validUntil,
  denials: [],
  kid: 2,
  signature: hex('snapshot-proof', 128),
  catalogs: [{ catalog, kid: 1, signature: hex('catalog-proof', 128) }],
};
const noticeDigest = hex('sharing-notice', 64);
export const PROFILE_SEEDS: Record<string, unknown> = {
  'me.getMeDataRequestsProfileExport response': {
    profile: {
      fields: {
        fullName: 'Alex Example',
        preferredName: 'Alex',
        email: null,
        birthDate: null,
        address: {
          line1: '14 Example Way',
          line2: 'Apt 4',
          city: 'Seattle',
          region: 'WA',
          postalCode: '98101',
          country: 'US',
        },
        mailingAddress: null,
      },
      verification: {
        birthDateLocked: false,
        birthDateSource: null,
        verifiedUntil: null,
        emailChoices: [],
      },
    },
    preferredNames: { items: [] },
    portraits: { items: [] },
    sharing: [{ orgId: IDS.org, passId: IDS.pass, state: 'pending', lastAccess: null }],
  },
  'me.getMeProfileSharing response': {
    items: [
      {
        policy,
        required: true,
        askAt: 'when_added',
        state: 'pending',
        passId: IDS.pass,
        templateName: 'Public skating',
      },
    ],
  },
  'me.getMeProfileSharingById response': {
    deskRequired: false,
    policy,
    noticeDigest,
    state: 'pending',
    required: true,
    askAt: 'when_added',
    revision: 1,
    fields: [{ output: 'full_name', available: true, assurance: 'self' }],
  },
  'me.postMeProfileSharingById request': { operation: 'accept', expectedRevision: 1, noticeDigest },
  'me.postMeProfileSharingById response': { state: 'approved', revision: 2 },
  'templates.getTemplatesProfilePolicies response': { items: [policy] },
  'templates.postTemplatesProfilePolicies request': policy,
  'templates.postTemplatesProfilePolicies response': policy,
  'nfc-keysets.postNfcRecordCatalogsTrust request': trust,
  'nfc-keysets.postNfcRecordCatalogs request': snapshot,
};
