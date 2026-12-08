import { type Allowed, once } from './openapi-secret-allowlist.ts';

const SHOWN_ONCE = 'issued once, in the response that creates it';
const API_KEY_OPS = [
  'api-keys.postApiKeysByIdRotate',
  'api-keys.postApiKeysMeRotate',
  'developer.postSandboxKey',
  'developer.postSandboxReopen',
];
const BADGE_RESET = 'scan-staff.postScanStaffByIdBadgePinReset';
const BADGE_CODE_OPS = [
  'scan-staff.postScanStaffByIdBadges',
  'scan-staff.postScanStaffByIdBadgesByBadgeIdSetupCode',
];

const PRACTICE_KIT_OPS = [
  'scan.postScanPracticeKitReset',
  'scan.postScanPracticeKitSync',
  'scanners.getScanPracticeKitsBySessionId',
  'scanners.postScanPracticeKits',
  'scanners.postScanPracticeKitsBySessionIdStaffByStaffIdReset',
];

export const ISSUED: readonly Allowed[] = [
  // One-time secrets: allowed only on the operation that issues them.
  once(
    'code',
    ['scanners.postScanningSessionsByIdJoinCodes'],
    `door join code, ${SHOWN_ONCE}; only its hash is kept`,
    {
      at: [''],
    },
  ),
  once('setupCode', [BADGE_RESET], `badge setup code, ${SHOWN_ONCE}; a replay answers null`, {
    at: ['setup'],
  }),
  once('setupCode', BADGE_CODE_OPS, `badge setup code, ${SHOWN_ONCE}; a replay answers null`, {
    at: [''],
  }),
  once('setup', [BADGE_RESET], 'holds the setup code and its expiry, shown once', {
    types: ['object'],
  }),
  once(
    'setup',
    ['metrics.getMetricsOverview', 'metrics.getMetricsPlatformOverview'],
    'setup progress counts, no credential',
    {
      types: ['object'],
    },
  ),
  once('token', ['orgs.postOrgScimToken'], `org directory sync bearer token, ${SHOWN_ONCE}`, {
    at: [''],
  }),
  once(
    'pin',
    ['scan-staff.postScanStaff', 'scan-staff.postScanStaffByIdResetPin', 'scan.postScanStaffPin'],
    `staff PIN, ${SHOWN_ONCE}; null on an Idempotency-Key replay`,
    {
      at: [''],
    },
  ),
  once(
    'pin',
    ['scanners.postScanningSessionsSetup'],
    `first staff PIN, ${SHOWN_ONCE}; null on a replay`,
    {
      at: ['staff'],
    },
  ),
  once(
    'secret',
    [
      'api-keys.postApiKeys',
      'connections.postConnectionsByIdZapierKey',
      'webhooks.postWebhookEndpoints',
      'webhooks.postWebhookEndpointsByIdCapturesSecret',
      'webhooks.postWebhookEndpointsByIdSecret',
      'webhooks.postWebhookEndpointsCapture',
    ],
    `API key or webhook signing secret, ${SHOWN_ONCE}`,
    {
      at: [''],
    },
  ),
  once('secret', API_KEY_OPS, `API key secret, ${SHOWN_ONCE}`, { at: ['key'] }),
  once('key', API_KEY_OPS, `minted or rotated API key; its secret is ${SHOWN_ONCE}`, {
    types: ['object'],
  }),
  once(
    'previousKey',
    ['developer.postSandboxReopen'],
    'id and name of the replaced key, no secret',
    {
      types: ['object'],
    },
  ),
  once(
    'webhookSecret',
    [
      'connections.patchConnectionsById',
      'connections.postConnections',
      'connections.postConnectionsByIdWebhookSecret',
    ],
    'webhook signing secret, only in the response that generated it (create, rotate, or a PATCH that switches to a generated one)',
  ),
  once(
    'token',
    [
      'cli.postSessionsToken',
      'developer.postTryToken',
      'scanners.postScannersByIdToken',
      'workbench.postToken',
    ],
    `CLI, try, scanner or Workbench token, ${SHOWN_ONCE}`,
    {
      at: [''],
    },
  ),
  once(
    'token',
    ['me.getMePasses'],
    'bundle `token` holds the pass ids of the bundle, returned on every read of the holder own passes',
    {
      at: ['bundle'],
    },
  ),
  once(
    'quadKey',
    ['scan.getScanRoster'],
    'the per-device key that matches typed QuadCodes offline; derived per roster epoch, held non-extractable, never a pass code',
    { at: [''] },
  ),
  once('deviceCode', ['cli.postSessions'], `CLI sign-in poll secret, ${SHOWN_ONCE}`),
  once(
    'password',
    ['scan.postScanTagJobsByIdTags'],
    'the per-tag NTAG PWD and PACK the writing device needs, once over TLS; sealed at rest and never returned again',
    { types: ['object'] },
  ),
  once(
    'passwordSource',
    ['scan.postScanTagJobsByIdTags'],
    'names where the tag password came from, never the password itself',
    { types: ['enum'] },
  ),
  once(
    'userCode',
    ['cli.postSessions'],
    'CLI sign-in code the person types; short-lived, not a credential alone',
  ),
  once('setupUrl', ['invitations.postInvitationsSetup'], `invitation setup link, ${SHOWN_ONCE}`),
  once(
    'code',
    [
      'passes.postPassesByIdGuestCode',
      'passes.postPassesByIdPrints',
      'scanners.postScannersByIdPairing',
    ],
    `guest code or scanner pairing code, ${SHOWN_ONCE}`,
    {
      at: [''],
    },
  ),
  once(
    'code',
    [
      'scanners.postScanSetups',
      'scanners.postScanners',
      'scanners.postScanningSessionsByIdDevices',
      'scanners.postScanningSessionsSetup',
    ],
    `device pairing code, ${SHOWN_ONCE}`,
    {
      at: ['pairing'],
    },
  ),
  once(
    'code',
    [
      'developer.deleteDevicePassesById',
      'developer.getDevicePasses',
      'developer.postDevicePasses',
      'developer.postDevicePassesByIdAgain',
      'developer.postDevicePassesByIdCode',
    ],
    'device pass install link; issued once on create, again and code, and null on every read and replay',
    {
      at: ['devicePass', 'items'],
      types: ['object'],
    },
  ),
  once(
    'fileKey',
    ['nfc-keysets.postNfcKeysets', 'nfc-keysets.postNfcKeysetsByIdRotate'],
    `NFC file key, ${SHOWN_ONCE}`,
    { at: ['keys'] },
  ),
  once(
    'metaKey',
    ['nfc-keysets.postNfcKeysets', 'nfc-keysets.postNfcKeysetsByIdRotate'],
    `NFC meta key, ${SHOWN_ONCE}`,
    { at: ['keys'] },
  ),
  once(
    'keys',
    ['nfc-keysets.postNfcKeysets', 'nfc-keysets.postNfcKeysetsByIdRotate'],
    `holds the NFC file and meta keys, ${SHOWN_ONCE}`,
    {
      types: ['object'],
    },
  ),
  once(
    'quadCode',
    [
      'passes.getPassesById',
      'passes.getPassesByIdVersionsByVersion',
      'passes.patchPassesById',
      'passes.postPasses',
      'passes.postPassesByIdPrintDrawn',
      'passes.postPassesByIdPrints',
      'passes.postPassesByIdPrintsByPrintIdVoid',
      'passes.postPassesByIdRenew',
      'passes.postPassesByIdStamps',
      'passes.putPassesByIdConnection',
      'passes.getPassesByIdPrints',
    ],
    'short typed code for staff, derived on read from the stored key and never stored itself; it is the wallet pass code, not a login secret',
    { at: ['', 'prints', 'items'] },
  ),
  once(
    'quadCode',
    ['me.getMePasses', 'me.getMePassesById'],
    'the holder own short typed code, shown only where the pass barcode is; derived on read from the stored key and never stored itself',
    { at: ['', 'items'] },
  ),
  once('notFoundCode', PRACTICE_KIT_OPS, 'a practice scan code no pass holds', { at: [''] }),
  // Not secrets: a scan code never leaves; the scanner hashes what it reads and compares.
  once('codeSalt', PRACTICE_KIT_OPS, 'per-kit random salt of the practice code digests', {
    at: [''],
  }),
  once(
    'codeDigest',
    PRACTICE_KIT_OPS,
    'HMAC-SHA-256 of a Test practice pass scan code under the kit salt; not the code',
    { at: ['passes'] },
  ),
  // Canary exemption, SK23 (Blue Team review opinion, not owner approval): Test practice
  // codes for the No printout sheet. One route, one field; rolling-canary-names.ts holds the same pair.
  once(
    'practiceCode',
    ['scan.getScanPracticeKitCodes'],
    "scan code of a Test practice pass of the device's own Test mirror, same exposure as the printed pack",
    { at: ['personas'] },
  ),
];
