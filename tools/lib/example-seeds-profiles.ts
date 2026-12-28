import { RECORD_SEEDS, validity } from './example-seeds-records.ts';
import { hex, IDS, SCAN_CODE } from './example-world.ts';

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
const partyApproval = '0193a1b2-7c00-7000-8000-30f3186d53f4';
const input = { code: SCAN_CODE, method: 'camera' };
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
  'scan.getScanPartiesIncluded response': [
    { unitId: IDS.visitor, visitId: IDS.event, number: 1, inside: true, canReturn: false },
  ],
  'scan.postScanPartiesIncludedVisit request': {
    unitId: IDS.visitor,
    visitId: IDS.event,
    direction: 'out',
    confirmed: true,
    idempotencyKey,
  },
  'scan.postScanPartiesIncludedVisit response': { receiptId: IDS.session, replay: false },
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
  'me.postMeProfileSharingReceiptPreview request': { locator: hex('visit-receipt', 32) },
  'me.postMeProfileSharingReceiptPreview response': {
    requestId: '0193a1b2-7c00-7000-8000-94dc8e60ab34',
    passId: IDS.pass,
    templateName: 'Public skating',
    askAt: 'first_scan',
    state: 'pending',
    required: false,
    policy: {
      ...policy,
      policyId: 'rink-receipt',
      familyId: 'rink-visit-receipt',
      purpose: 'visit_receipt',
      channel: 'email_delivery',
      audienceId: 'beneficiary',
      audience: 'Beneficiary',
      outputs: ['email'],
      assurance: 'endpoint',
      allowedRequired: [false],
      retention: 'Until the receipt is sent',
      alternative: 'No receipt',
    },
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
  'me.postMeAdmissionPreselections response': { id: partyApproval, expiresAt },
  'scan.postScanPartiesReview request': input,
  'scan.postScanPartiesReview response': {
    approvalId: partyApproval,
    idempotencyKey,
    admitted: 2,
    included: 1,
  },
  'scan.postScanProfileChecks request': { input, idempotencyKey, actionId, partyApproval },
  'scan.postScanParties request': {
    approvalId: partyApproval,
    idempotencyKey,
    continuation: IDS.session,
    input,
    actionId,
  },
  'scan.postScanParties response': { receiptId: IDS.scan, admitted: 2, replay: false },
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
    selectedPassId: IDS.pass,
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
  'scan.postScanProfileDeskResetTarget request': {
    presentation: hex('desk-reset', 43),
    idempotencyKey,
    actionId,
  },
  'scan.postScanProfileDeskResetTarget response': { invitationId: IDS.event, actionId },
  ...RECORD_SEEDS,
};
