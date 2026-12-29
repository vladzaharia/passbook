import {
  ALG_P256,
  encodeTagRecord,
  hexToBytes,
  issuedFromMs,
  recordToBase64Url,
  SIG_LEN,
} from '../../src/shared/tag-record.ts';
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
      resource: IDS.template,
      purpose: 'admission',
      action: 'check-in',
      rosterRequired: true,
      risk: 'repeatable',
      minimumProof: 'record',
      ...validity,
    },
  ],
};
const snapshot = {
  scope,
  keys,
  issuedAt: validity.validFrom,
  expiresAt: validity.validFrom + 8 * 3_600_000,
  denials: [],
  kid: 2,
  signature: hex('snapshot-proof', 128),
  catalogs: [{ catalog, kid: 1, signature: hex('catalog-proof', 128) }],
};

const binding = {
  bindingId: IDS.holder,
  assignmentId: IDS.session,
  assignmentGeneration: 1,
  credentialId: IDS.device,
  ownerGeneration: 1,
  credentialGeneration: 2,
};
const assignment = {
  ...binding,
  units: [{ catalog: 1, product: 1, unit: 1, startHours: 0, durationHours: 4 }],
};
const now = validity.validFrom + 60_000;
const recordId = hex('basic-issue', 64);
const hint = '7F3A';
const uid = '04010203040506';
const deviceJob = {
  id: IDS.job,
  kind: 'write',
  state: 'active',
  passTitle: 'Day pass',
  tagHint: null,
  holderInitials: null,
  binding: 'pass',
  lock: 'none',
  targetCount: 1,
  doneCount: 0,
  requestedByName: 'Sam Rivera',
  expiresAt: now + 120_000,
  takeOver: false,
  compact: true,
};
// A single entry with an inert signature, so this example cannot authorize a visit.
const bytes = recordToBase64Url(
  encodeTagRecord(
    {
      alg: ALG_P256,
      kid: 0,
      issued: issuedFromMs(now),
      ttlHours: 4,
      serial: 1,
      handle: hex('basic-handle', 16),
      entries: assignment.units,
    },
    hexToBytes(hex('structural-only', 2 * SIG_LEN)),
  ),
);
export const RECORD_SEEDS: Record<string, unknown> = {
  'nfc-tags.postNfcOrgsByOrgIdCarriers request': {
    blank: { uid },
    lotId: 'Lot-05',
    condition: 'verified_stock',
  },
  'nfc-tags.postNfcOrgsByOrgIdCarriers response': {
    carrierId: '0193a1b2-7c00-7000-8000-a9abcc2eeb6b',
    generation: 0,
    state: 'commissioned',
    hint,
  },
  'scan.getScanTagJobsCurrent response': {
    job: { ...deviceJob, state: 'pending', expiresAt: now + 90_000 },
  },
  'scan.postScanTagJobsByIdShown response': deviceJob,
  'scan.postScanTagJobsByIdCancel response': { ...deviceJob, state: 'cancelled' },
  'scan.postScanTagJobsByIdTags request': {
    idem: IDS.idem,
    read: {
      uid,
      uidRandom: false,
      tech: 'a',
      source: 'native',
      type: 'type2',
      chip: 'NTAG 213',
      capacity: 141,
      locked: false,
      ndefWritable: true,
      record: { state: 'absent', location: 'type2' },
    },
    compact: true,
  },
  'scan.postScanTagJobsByIdTags response': {
    id: '0193a1b2-7c00-7000-8000-94dc8e60ab12',
    tier: 'basic',
    lock: 'none',
    password: null,
    expiresAt: now + 30_000,
    payload: { type: 'U', value: 'https://passbook.mobile/t/northwind-test-example' },
    record: { id: recordId, bytes },
  },
  'nfc-keysets.postNfcRecordCatalogsAssignments request': { orgId: IDS.org, passId: IDS.pass },
  'nfc-keysets.postNfcRecordCatalogsAssignments response': {
    items: [{ ...binding, orgId: IDS.org, passId: IDS.pass, templateId: IDS.template, hint }],
  },
  'nfc-keysets.postNfcRecordCatalogsIssue request': {
    scope,
    jobId: IDS.job,
    bindingId: assignment.bindingId,
    step: 1,
    kid: 0,
    uid,
    layout: { chip: 'ntag213', linkBytes: 45, preservedBytes: 5, availableBytes: 144 },
    subjects: [assignment],
  },
  'nfc-keysets.postNfcRecordCatalogsIssue response': { recordId },
  'nfc-keysets.postNfcRecordCatalogsTrust request': trust,
  'nfc-keysets.postNfcRecordCatalogs request': snapshot,
};
