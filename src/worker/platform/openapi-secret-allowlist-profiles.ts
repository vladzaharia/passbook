import { type Allowed, meta } from './openapi-secret-allowlist.ts';
export const PROFILE_METADATA: readonly Allowed[] = [
  meta('postalCode', 'postal address field visible to its owner or via the approved staff view', {
    at: ['address', 'mailingAddress'],
    ops: ['me.getMeProfile', 'me.getMeDataRequestsProfileExport'],
  }),
  meta('postalCode', 'the address in an expressly authorized private staff display', {
    at: ['value'],
    ops: ['scan.postScanProfileChecksByIdView', 'scan.postScanProfileDeskResetView'],
  }),
  meta('scopeKey', 'the scanner session and credential revision stamps for this roster', {
    at: ['manifest'],
    ops: ['scan.getScanRoster'],
  }),
  meta('signingKey', 'public verification key and algorithm for checking the roster signature', {
    at: ['anchor'],
    types: ['object'],
    ops: ['scan.getScanRoster'],
  }),
  meta('operationKey', 'public operation UUID for party selection, never an authorization', {
    at: [''],
    ops: ['me.getMeAdmissionPreselections', 'me.postMeAdmissionPreselectionsGuestOptions'],
  }),
  meta('idempotencyKey', 'retry UUID matching the submitted visit', {
    at: [''],
    ops: [
      'scan.postScanPartiesReview',
      'scan.postScanPresentationsIntent',
      'scan.postScanKioskStaffProfilePresentationsIntent',
    ],
  }),

  meta('issuerKey', 'public verification key for a device ticket allocation', {
    at: ['unitAuthority'],
    ops: [
      'scan.deleteScanStaff',
      'scan.getScanSession',
      'scan.postScanPair',
      'scan.postScanStaff',
      'scan.postScanStaffBadge',
      'scan.postScanStaffBadgePin',
      'scan.postScanStaffExtend',
      'scan.postScanStaffPin',
      'scan.postScanStaffStepUp',
      'scanners.postScanningSessionsJoinStaff',
    ],
  }),
  meta('issuerKey', 'issuer public key for validating the signed allocation', {
    at: ['manifest'],
    ops: ['scan.postScanUnitAllocations'],
  }),
  meta('readerKey', 'public reader verification key for signed unit events and close', {
    at: ['manifest'],
    ops: ['scan.postScanUnitAllocations'],
  }),
];
