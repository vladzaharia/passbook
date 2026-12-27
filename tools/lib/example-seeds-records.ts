import { hex, IDS } from './example-world.ts';

const scope = {
  orgId: IDS.org,
  mode: 'test',
  audience: 'main-entrance',
  profile: 'basic',
  epoch: 1,
};
export const validity = { validFrom: 1_795_996_800_000, validUntil: 1_796_083_200_000 };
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

const assignment = {
  bindingId: IDS.holder,
  assignmentId: IDS.session,
  assignmentGeneration: 1,
  credentialId: IDS.pass,
  ownerGeneration: 1,
  credentialGeneration: 2,
  units: [{ catalog: 1, product: 1, unit: 1, startHours: 0, durationHours: 4 }],
};
export const RECORD_SEEDS: Record<string, unknown> = {
  'nfc-keysets.postNfcRecordCatalogsIssue request': {
    scope,
    jobId: IDS.job,
    bindingId: assignment.bindingId,
    step: 1,
    kid: 0,
    uid: '04010203040506',
    layout: { chip: 'ntag213', linkBytes: 45, preservedBytes: 5, availableBytes: 144 },
    subjects: [assignment],
  },
  'nfc-keysets.postNfcRecordCatalogsIssue response': { recordId: hex('basic-issue', 64) },
  'nfc-keysets.postNfcRecordCatalogsTrust request': trust,
  'nfc-keysets.postNfcRecordCatalogs request': snapshot,
};
