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
const selectionKey = {
  scopeId: IDS.event,
  scannerId: IDS.scanner,
  sessionId: IDS.session,
  passId: IDS.pass,
  operationKey: IDS.idem,
};
const selection = {
  ...selectionKey,
  expectedUserId: IDS.user,
  role: 'member',
  included: 1,
  guestApprovals: [],
};
const digest = hex('party-of-two', 64);
const device = 'West entrance';
const event = 'Public skating';
const idempotencyKey = IDS.idem;
const actionId = 'check_in';
const expiresAt = validity.validUntil;
const fields = [{ output: 'full_name', available: true, assurance: 'self' }];
const sharedProof = {
  intent: { idempotencyKey, actionId, expiresAt, signature: hex('intent', 43) },
  sealed: {
    version: 1,
    readerId: IDS.scanner,
    readerGeneration: 1,
    ephemeral: hex('ephemeral', 87),
    iv: hex('iv', 16),
    ciphertext: hex('ciphertext', 240),
    signature: hex('envelope', 86),
  },
};
const notice = {
  deskRequired: false,
  policy,
  noticeDigest,
  state: 'pending',
  required: true,
  askAt: 'when_added',
  revision: 1,
  fields: [{ output: 'full_name', available: true, assurance: 'self' }],
};
const cardPresentation = { presentation: IDS.session };
const cardContinuation = { continuation: IDS.session };
const { recipient, audience, alternative } = policy;
const conditions = [
  { recipient, audience, alternative, fields: ['Full name'], askAt: 'when_added' },
];
export const PROFILE_SEEDS: Record<string, unknown> = {
  'me.postMeProfilePassesSeatPreview response': { conditions },
  'me.getMeProfilePassesByIdCards response': { conditions },
  'scan.postScanKioskStaffProfileDeskOpen request': {
    challengeId: IDS.event,
    presentation: hex('presentation', 43),
    idempotencyKey,
  },
  'scan.postScanKioskStaffProfileDeskAdmit request': {
    caseId: IDS.event,
    continuation: IDS.session,
    idempotencyKey,
  },
  'scan.postScanKioskStaffProfileDeskAdmit response': { screen: 'welcome', card: { band: 'in' } },
  'scan.postScanKioskStaffProfileDeskCardOnlyPreview response': {
    ...cardPresentation,
    recipient: policy.recipient,
  },
  'scan.postScanKioskStaffProfileDeskCardOnlySave request': cardPresentation,
  'scan.postScanKioskStaffProfileDeskCardOnlyView request': cardPresentation,
  'scan.postScanKioskStaffProfileDeskCardOnlySave response': cardContinuation,
  'scan.postScanKioskStaffProfileDeskCardOnlyOutcome response': cardContinuation,
  'scan.postScanProfileDeskCardOnlyPreview response': {
    ...cardPresentation,
    recipient: policy.recipient,
  },
  'scan.postScanProfileDeskCardOnlySave request': cardPresentation,
  'scan.postScanProfileDeskCardOnlyView request': cardPresentation,
  'scan.postScanProfileDeskCardOnlySave response': cardContinuation,
  'scan.postScanProfileDeskCardOnlyOutcome response': cardContinuation,
  'scan.postScanProfileReferralsExchange response': {
    request: {
      kind: 'help',
      topic: 'scanner_help',
      needs: 'manager',
      zoneId: null,
      requestHash: null,
      passId: null,
      scanId: null,
      reasonCode: null,
      actionId: null,
      amount: null,
      max: null,
      decidedLevel: null,
      comingName: null,
      extendedAt: null,
      claimedByStaffId: null,
      claimedByScannerId: null,
      claimedAt: null,
      decidedByStaffId: null,
      decidedByScannerId: null,
      decidedAt: null,
      denyReason: null,
      resolvedBy: null,
      grantExpiresAt: null,
      usedScanId: null,
      noteCount: 0,
      version: 1,
    },
    responders: 0,
    reachable: false,
  },
  'me.postMeProfileSharingVisitPreview response': {
    device,
    site: 'Northwind Ice Arena',
    passId: IDS.pass,
    templateName: 'Weekend pass',
    expiresAt,
    notice: {
      deskRequired: false,
      policy,
      noticeDigest,
      state: 'pending',
      required: true,
      askAt: 'first_scan',
      revision: 1,
      fields,
    },
  },
  'me.postMeProfileSharingVisitDecision request': {
    operation: 'accept',
    expectedRevision: 1,
    noticeDigest,
  },
  'me.getMeProfileSharingByIdDeskReset response': {
    expiresAt,
    noticeDigest,
    policy,
    fields,
    revision: 2,
  },
  'me.postMeProfileSharingByIdDeskReset request': { expectedRevision: 2, noticeDigest },
  'scan.postScanUnitAllocationsClose request': {
    sequence: 1,
    receipt: { operationKey: idempotencyKey, sequence: 1 },
  },
  'scan.postScanProfileDeskResetOutcome response': { continuation: IDS.session },
  'me.getMeAdmissionPreselections response': [
    { ...selectionKey, event, device, title: 'Season membership', maxGuests: 2 },
  ],
  'me.postMeAdmissionPreselectionsPreview request': selection,
  'me.postMeAdmissionPreselectionsPreview response': {
    event,
    device,
    role: 'member',
    entrants: 2,
    included: 1,
    remaining: 2,
    digest,
  },
  'me.postMeAdmissionPreselections request': { selection, digest },
  'me.postMeProfileSharingByIdDeskPreview response': {
    challengeId: IDS.session,
    device,
    site: 'Ice arena',
    expiresAt,
    requestRevision: 1,
    noticeDigest,
  },
  'me.postMeProfileSharingByIdDeskAuthorize request': {
    challengeId: IDS.session,
    expectedRevision: 1,
    noticeDigest,
  },
  'scan.postScanProfileDeskChallenge request': {
    idempotencyKey,
    actionId,
    admissionOperationKey: IDS.event,
  },
  'scan.postScanProfileDeskReceipt request': { idempotencyKey, receiptFor: IDS.event },
  'scan.postScanPresentationsRedeem request': {
    idempotencyKey,
    presentation: hex('presentation', 43),
    continuation: IDS.session,
  },
  'scan.postScanPresentationsShared request': sharedProof,
  'me.postMeProfilePassesByIdCarriers request': {
    expectedUserId: IDS.user,
    handoff: hex('handoff', 43),
    sharedProof,
  },
  'me.getMeProfilePassesBeneficiaryCards response': [
    { passId: IDS.pass, name: 'Skating membership', organization: 'Northwind Ice Arena' },
  ],
  'scan.getScanRoster response': {
    entries: [],
    cursor: null,
    asOf: validity.validFrom,
    validUntil: validity.validUntil,
    sig: hex('roster-stamp', 64),
  },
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
  'me.getMeProfileSharingById response': notice,
  'me.postMeProfileSharingByIdSample response': {
    ...notice,
    sample: { revision: 2, projection: 'inactive' },
  },
  'me.postMeAdmissionPreselectionsInvite request': { ...selectionKey, expectedUserId: IDS.user },
  'me.postMeAdmissionPreselectionsGuestOptions response': [
    { ...selectionKey, event, device, title: 'Guest ticket' },
  ],
  'me.postMeProfileSharingById request': { operation: 'accept', expectedRevision: 1, noticeDigest },
  'me.postMeProfileSharingById response': { state: 'approved', revision: 2 },
  'templates.getTemplatesProfilePolicies response': { items: [policy] },
  'templates.postTemplatesProfilePolicies request': policy,
  'templates.postTemplatesProfilePolicies response': policy,
  'nfc-keysets.postNfcRecordCatalogsTrust request': trust,
  'nfc-keysets.postNfcRecordCatalogs request': snapshot,
};
