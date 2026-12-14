// Values for fields whose meaning the field name does not tell: codes the server writes into plain strings, fields an
// everyday record leaves empty, and free text, which comes from its family's sentences (example-text.ts).
// Each code rule cites where the server writes it, so a reader can check the example against the code.

import { EFFECTIVE, TAG_TYPE } from './example-canon.ts';
import { type Family, familyOf, PROSE_KEYS, sentenceFor } from './example-text.ts';
import { BUNDLE_URL, IDS, JOIN_URL, PAIRING_CODE, SCAN_CODE, T } from './example-world.ts';

/** Leave an optional field out: the server omits it in the everyday case. */
export const OMIT = Symbol('omit');

type Rule = [op: RegExp, path: RegExp, value: unknown | ((path: string) => unknown)];
const ANY = /./;
const nth =
  <T>(list: readonly T[]) =>
  (path: string): T =>
    list[Number(path.match(/\[(\d+)\](?!.*\[\d+\])/)?.[1] ?? 0) % list.length] as T;

const PNG_1PX =
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';

const RULES: Rule[] = [
  // Practice observed (modules/rehearsal/repo-observed.ts): a message's or rule's own state column.
  [/^rehearsal\.getPracticeObserved$/, /(^|\.)items\[\d+\]\.state$/, 'draft'],
  // The accepted passes feed (modules/scan/accepted-passes.ts): the org's brand and zone, and the clock the forms
  // draw their dates at.
  [/^scan\.getScanAcceptedPasses$/, /^org\.color$/, '#1f2937'],
  [/^scan\.getScanAcceptedPasses$/, /^timeZone$/, 'America/Los_Angeles'],
  [/^scan\.getScanAcceptedPasses$/, /(^|\.)now$/, '2026-12-05T18:00:00.000Z'],
  [
    /^scan\.getScanAcceptedPasses$/,
    /(^|\.)assets\.(logo|art)$/,
    '/api/v1/scan/accepted-passes/tpl/assets/logo.png?v=1',
  ],
  // Training progress and sign-off (modules/scan/training-service.ts): the kit edition a person practised on, and the
  // console user who signed them off.
  [/^scan(-staff)?\./, /(^|\.)(progress\[\d+\]\.|items\[\d+\]\.)?kitEdition$/, '2026-12'],
  [/^scan-staff\./, /(^|\.)signOffs\[\d+\]\.signedOffBy$/, IDS.user],
  // The message an org sends when it declines or extends a data request (modules/data-requests/service.ts).
  [/^data-requests\./, /(^|\.)response$/, 'Kept for tax law.'],
  [/^data-requests\./, /(^|\.)receipt\.verified$/, true],
  [/^me\.postMeDataRequests$/, /(^|\.)note$/, 'I no longer use this venue.'],
  // A print design is named by its slug; an option's values and default are the design's own words (contracts/print-designs.ts).
  [/^print-designs\./, /(^|\.)options\[\d+\]\.id$/, 'band'],
  [/^print-designs\./, /(^|\.)slots\[\d+\]\.id$/, 'title'],
  [/^print-designs\./, /(^|\.)slots\[\d+\]\.type$/, 'text'],
  [/^print-designs\./, /(^|\.)slots\[\d+\]\.editable$/, true],
  [/^print-designs\./, /(^|\.)slots\[\d+\]\.bind$/, { role: 'title' }],
  [/^print-designs\./, /(^|\.)(designs\[\d+\]\.)?id$/, 'daypass-bold'],
  [/^print-designs\./, /(^|\.)design$/, 'daypass-bold'],
  // A block's `fromHash` is the 16-hex digest of its baseline copy (passkit/print/blocks/baseline.ts).
  [/^print-designs\./, /(^|\.)fromHash$/, '0123456789abcdef'],
  [/^print-designs\./, /(^|\.)options\.\w+$/, 'thin'],
  // A fit event names a block and a slot of the design, and what fitting did (passkit/print/blocks/fit-face.ts).
  [/^print-designs\.postOrgsByOrgIdPrintDesignsFit$/, /(^|\.)fit\[\d+\]\.block$/, 'notes'],
  [/^print-designs\.postOrgsByOrgIdPrintDesignsFit$/, /(^|\.)fit\[\d+\]\.event$/, 'shrunk'],
  [/^print-designs\.postOrgsByOrgIdPrintDesignsFit$/, /(^|\.)fit\[\d+\]\.face$/, 'front'],
  [/^print-designs\.postOrgsByOrgIdPrintDesignsFit$/, /(^|\.)fit\[\d+\]\.size$/, 'cr80'],
  [/^print-designs\.postOrgsByOrgIdPrintDesignsFit$/, /(^|\.)fit\[\d+\]\.(to|region|rows)$/, OMIT],
  // A save-time block issue carries a PAPER_BLOCK_* code (passkit/template/paper-block-issues.ts).
  [
    /^print-designs\.postOrgsByOrgIdPrintDesignsFit$/,
    /(^|\.)issues\[\d+\]\.code$/,
    'PAPER_BLOCK_KEEP',
  ],
  [
    /^print-designs\.postOrgsByOrgIdPrintDesignsFit$/,
    /(^|\.)issues\[\d+\]\.message$/,
    'Terms did not fit and cannot be cut.',
  ],
  [
    /^print-designs\.postOrgsByOrgIdPrintDesignsFit$/,
    /(^|\.)issues\[\d+\]\.path$/,
    'paper.blocks.regions.details.blocks[0]',
  ],
  [/^print-designs\./, /(^|\.)blueprints\[\d+\]$/, 'starter-day-pass'],
  // A bulk print part names its paper size by id (contracts/prints.ts).
  [/^passes\.getPassesBulkPrintByJobId$/, /(^|\.)parts\[\d+\]\.size$/, 'cr80'],
  [/^print-designs\./, /(^|\.)blueprint$/, 'starter-day-pass'],
  [/^print-designs\./, /(^|\.)offers\[\d+\]$/, 'daypass-photo'],
  [/^print-designs\./, /(^|\.)options\[\d+\]\.values\[\d+\]$/, nth(['wide', 'thin'])],
  [/^print-designs\./, /(^|\.)options\[\d+\]\.default$/, 'wide'],
  [/^print-designs\./, /(^|\.)defaultFor\[\d+\]\.format$/, 'card-landscape'],
  // An operation's kind is a dotted name from the registry, a step's state is its own word.
  [/^operations\./, /(^|\.)kind$/, 'bulk.run'],
  // A result link is an app path; its ids are plain id words.
  [/^operations\./, /(^|\.)result\.href$/, '/admin/passes'],
  [/^operations\./, /(^|\.)result\.ids\.\w+$/, 'northwind'],
  // A start that answers 202 carries the same operation (a sandbox action, in the developer area).
  [/^wallet-identities\.postPlatformAppleIdentityMoves$/, /(^|\.)kind$/, 'identity.move'],
  [/^developer\./, /(^|\.)operation\.kind$/, 'sandbox.delete'],
  // A Polaris ID start answers the same operation (platform area).
  [/^polaris-operations\./, /(^|\.)operation\.kind$/, 'idp.check'],
  [/^polaris-access\./, /(^|\.)operation\.kind$/, 'idp.offboard'],
  [/^polaris-setup\./, /(^|\.)operation\.kind$/, 'idp.setup'],
  // The binding's ledger: who made a call, and the open difference it found.
  [/^polaris-platform\./, /\.items\[\d+\]\.actor$/, 'idp_sync'],
  [/^polaris-platform\./, /\.items\[\d+\]\.kind$/, 'unknown_member'],
  // The status answer: the binding's layout, the issue codes it names and the role they point at.
  [/^polaris-platform\.getPlatformIdp$/, /(^|\.)layout$/, 'v2'],
  [/^polaris-platform\.getPlatformIdp$/, /(^|\.)origin$/, 'https://id.northwind.example'],
  [/^polaris-platform\.getPlatformIdp$/, /(^|\.)setupBlock\[\d+\]$/, 'client_missing'],
  [/^polaris-platform\.getPlatformIdp$/, /(^|\.)issues\[\d+\]\.code$/, 'role_unplaced'],
  [/^polaris-platform\.getPlatformIdp$/, /(^|\.)issues\[\d+\]\.role$/, 'support'],
  [/^polaris-platform\.getPlatformIdp$/, /(^|\.)allowedRoles\[\d+\]$/, 'support'],
  [/^developer\./, /(^|\.)operation\.result\.href$/, '/developers/quickstart'],
  [/^developer\./, /(^|\.)operation\.result\.ids\.\w+$/, 'northwind'],
  // Scan answers. A tag's passes and a group's members carry a scan reason only when refused (scan/tag-choose.ts,
  // scan/group.ts); the everyday answer admits them.
  [/^scans?\./, /\.tag\.passes\[\d+\]\.reason$/, null],
  [/^scans?\./, /\.members\[\d+\]\.reason$/, null],
  [/^scans?\./, /\.members\[\d+\]\.refusedReason$/, OMIT],
  // A batch item carries a plain code or a sealed one, never both.
  [/^scan\.postScanBatch$/, /^\.?items\[\d+\]\.sealed$|(^|\.)sealed$/, OMIT],
  // A help request carries a request hash and a scan reason only when it answers a refused or locked act (scan/help-raise-facts.ts).
  [/^scan(ners)?\.\w+ScanHelp/, /(^|\.)(requestHash|reasonCode)$/, null],
  // An override summary names a reason only for a held scan; its challenge is the override's id.
  [/^scan\.postScanApprovalsOverride$/, /^\.summary\.reason$/, null],
  [/^scan\.postScanApprovalsOverride$/, /^\.challenge$/, IDS.zone],
  // A responder's help detail: the held scan the summary describes, a plain admit.
  [/^scan\.getScanHelpById$/, /^\.summary\.action$/, 'Let in again'],
  [/^scan\.getScanHelpById$/, /^\.summary\.(amount|max)$/, null],
  // An approval the holder sees: what was approved, who asked (scan/approvals-list.ts).
  [/^me\.getMeApprovals$/, /\.items\[\d+\]\.summary$/, 'Refund approved'],
  [/^me\.getMeApprovals$/, /\.items\[\d+\]\.requester$/, 'Sam K.'],
  [/^me\.getMeApprovalsById$/, /^\.summary$/, 'Refund approved'],
  [/^me\.getMeApprovalsById$/, /^\.requester$/, 'Sam K.'],
  // The role catalogue: the first level, Admin (shared/copy/org-roles.ts).
  [/^orgs\.getOrgsByIdRoles$/, /^\.levels\[0\]\.summary$/, 'Everything, including members.'],
  [/^orgs\.getOrgsByIdRoles$/, /^\.addOns\[0\]\.summary$/, 'Create and edit templates.'],
  // A check-in moves no value: a scan record's `value` is for value actions (add, take, set).
  [/^scans?\./, /\.items\[\d+\]\.value$/, null],
  [ANY, /\.byReason\[\d+\]\.reason$/, nth(['already_done', 'expired', 'no_balance'])],
  [ANY, /\.overrides\.latest\[\d+\]\.reason$/, nth(['already_done', 'no_balance'])],
  // The native shell reports VAS; a working reader reports no reason (scanning-sessions.ts).
  [ANY, /\.vas\.reason$/, ''],
  // The scanner app list: an AltStore source on iOS, an F-Droid repo on Android (shared/scanner-apps.ts).
  [/^me\.getScannerApps$/, /^\.ios\[\d+\]\.platform$/, 'ios'],
  [/^me\.getScannerApps$/, /^\.android\[\d+\]\.platform$/, 'android'],
  [/^me\.getScannerApps$/, /^\.ios\[\d+\]\.kind$/, 'altstore'],
  [/^me\.getScannerApps$/, /^\.android\[\d+\]\.kind$/, 'fdroid'],
  [/^me\.getScannerApps$/, /^\.ios\[\d+\]\.label$/, 'AltStore source'],
  [/^me\.getScannerApps$/, /^\.android\[\d+\]\.label$/, 'F-Droid repo'],
  [
    /^me\.getScannerApps$/,
    /^\.ios\[\d+\]\.url$/,
    'https://vladzaharia.github.io/passbook/altstore/source.json',
  ],
  [
    /^me\.getScannerApps$/,
    /^\.android\[\d+\]\.url$/,
    'https://vladzaharia.github.io/passbook/fdroid/repo?fingerprint=B1487911B4DCC4D9B797DE9E7A1500245FD27171A90C807A1AB0FF352ABD2425',
  ],
  [/^me\.getScannerApps$/, /^\.(ios|android)\[\d+\]\.availability$/, 'sideload'],
  // An Operator's linked Scanner screens: a device name, not a person.
  [/^scan\./, /\.linked\[\d+\]\.name$/, 'Front door'],
  [ANY, /(^|\.)pairing\.code$/, PAIRING_CODE],
  [/^scan\.postScanPair|^scanners\.postScannersByIdPairing$/, /^\.code$/, PAIRING_CODE],
  [
    /^scan\.postScanPair|^scanners\.postScannersByIdPairing$/,
    /^\.url$/,
    `https://passbook.mobile/scan#pair=${PAIRING_CODE}`,
  ],
  [ANY, /(^|\.)pairing\.url$/, `https://passbook.mobile/scan#pair=${PAIRING_CODE}`],
  // A pairing code lasts ten minutes (scan/pairing.ts PAIR_TTL_MS).
  [ANY, /(^|\.)pairing\.expiresAt$/, T.now + 10 * 60_000],
  [/^scanners\.postScannersByIdPairing$/, /^\.expiresAt$/, T.now + 10 * 60_000],
  [
    /^scanners\./,
    /\.ref$/,
    (p: string) =>
      /zones/.test(p) ? 'main-hall' : /events/.test(p) ? 'open-climbing' : 'front-desk',
  ],
  // A kit edition is four hex digits of the door's settings (modules/scan/practice-kit.ts); a chapter is a kit chapter id.
  [/ScanPractice/, /(^|\.)edition$/, 'A3F9'],
  [/ScanPractice/, /(^|\.)chapter$/, 'ins_outs'],
  [/ScanPractice/, /(^|\.)notFoundCode$/, SCAN_CODE],
  // A pass's code digest is the HMAC-SHA-256 hex of its scan code under the kit's random salt.
  [
    /ScanPractice/,
    /(^|\.)codeDigest$/,
    '3f9a0c4e1b7d2a6f8e5c0b9d4a7f1e3c6b2d8a0f5e9c1b4d7a3f6e0c2b8d5a19',
  ],
  // A practice code is a scan code: the canary keeps its field name out of every reference example, so the list is empty.
  [/^scan\.getScanPracticeKitCodes$/, /(^|\.)personas$/, []],
  [/ScanPractice/, /(^|\.)codeSalt$/, 'q7Lm2Xc9Vt4Rp8Ks1Dw6Hy3Bn5Fj0Ga7Ze2Uo9Ci4Tx'],
  [/^scan\.getScanDevices$/, /\.coverage\[\d+\]$/, IDS.zone],
  [/^scan\./, /(\.input|\.card|\.items\[\d+\])\.code$/, SCAN_CODE],
  [/^roll-calls\.|RollCall/, /\.results\[\d+\]\.code$/, OMIT],
  [ANY, /\.customer\.greet$/, 'Hi, Ada'],
  [ANY, /\.customer\.until$/, 'Good until 1:07 PM'],
  [ANY, /\.customer\.lane$/, 'A'],
  [ANY, /\.screenInfo\.passes\[\d+\]\.art\.logoText$/, 'Northwind'],
  [ANY, /\.screenInfo\.passes\[\d+\]\.key$/, 'a1b2a1b2a1b2a1b2'],
  // Links: a bundle's and a join link's pages, the org's web logo, an endpoint's URL (bundles/service.ts,
  // join/links-state.ts, orgs/brand.ts).
  [/^bundles\./, /(^|\.items\[\d+\])\.url$/, BUNDLE_URL],
  [/^join-links\./, /\.link\.url$/, JOIN_URL],
  [ANY, /\.webLogo\.url$/, `/brand/${IDS.org}/9f2c4e1a7b3d.png`],
  [
    /^templates\./,
    /\.assetBaseUrl$/,
    `https://passbook.mobile/api/v1/templates/${IDS.template}/versions/3/assets`,
  ],
  [
    /^developer\./,
    /\.endpoints\[\d+\]\.url$/,
    'https://bookings.northwind.example.com/hooks/passbook',
  ],
  // No provider is released, so no pass offers a Google or Samsung save (wallet-providers/offers.ts).
  [ANY, /\.walletOffers$/, []],
  // Google and Samsung issuance is gated until the platform releases them (contracts/wallet-providers.ts).
  [ANY, /\.(walletIssuance\.\w+|issuance)$/, { state: 'disabled', reason: 'not_released' }],
  // Org sign-on config (modules/org-sso): the email domains it claims, the proof record each publishes, and the
  // write-only client secret a request carries.
  [
    /^orgs\.(get|put)OrgSso$/,
    /(^|\.)domains(\[\d+\])?$/,
    (p: string) => (/\[\d+\]$/.test(p) ? 'example.com' : ['example.com']),
  ],
  [/^orgs\.(get|put)OrgSso$/, /(^|\.)domains\[\d+\]\.domain$/, 'example.com'],
  [/^orgs\.(get|put)OrgSso$/, /(^|\.)domains\[\d+\]\.recordValue$/, 'passbook-verify=k3v9q2x7m1'],
  [/^orgs\.putOrgSso/, /(^|\.)clientSecret$/, 'idp-client-secret-value'],
  // A Google Wallet issuer id is a long number (wallet-providers); a finished provisioning run is on its last step.
  [ANY, /\.issuerId$/, '3388000000022843210'],
  [
    /^(identities|identity-runs|wallet-platform|wallet-credentials|pass-setup)\./,
    /(^|\.run|\.items\[\d+\])\.step$/,
    'done',
  ],
  [/^developer\./, /^\.signInUrl$/, 'https://passbook.mobile/login'],
  [/^developer\./, /^\.invitedBy$/, ['Northwind Climbing']],
  [/^developer\./, /^\.href$/, 'https://passbook.mobile/developers/logs'],
  [/^wallet-platform\..*Release$/, /^\.status$/, 'released'],
  // A print that is not voided has no void cause.
  [/Prints/, /(^|\.items\[\d+\])\.voidCause$/, null],
  // The paper size of the pass's design.
  [/Prints/, /^(\.prints\[\d+\])?\.size$/, 'letter'],
  // A tag bound to a pass is the pass's, not a person's; its type is the member wristband.
  [/^(nfc-tags|scan)\./, /\.binding\.userId$/, null],
  [/^(nfc-tags|scan)\./, /\.type\.name$/, TAG_TYPE.name],
  [/^(nfc-tags|scan)\./, /\.type\.id$/, TAG_TYPE.id],
  // A Secure tag program passes hex APDUs and tag answers (contracts/nfc-tag-programs.ts); the bytes are dummies.
  [/TagPrograms/, /(^|\.)scope$/, OMIT],
  [/TagPrograms$/, /(^|\.)responses\[\d+\]$/, 'a1a1a1a1a1a1a1a1'],
  [/TagPrograms$/, /(^|\.)apdus\[\d+\]$/, 'a2a2a2a2a2a2a2a2'],
  [/TagProgramsByIdAuth$/, /(^|\.)responses\[\d+\]$/, 'b1b1b1b1b1b1b1b1'],
  [/TagProgramsByIdAuth$/, /(^|\.)apdus\[\d+\]$/, 'b2b2b2b2b2b2b2b2'],
  [/TagProgramsByIdProbe$/, /(^|\.)responses\[\d+\]$/, 'c1c1c1c1c1c1c1c1'],
  [/TagProgramsByIdProbe$/, /(^|\.)apdus\[\d+\]$/, 'c2c2c2c2c2c2c2c2'],
  [/TagProgramsByIdReauth$/, /(^|\.)responses\[\d+\]$/, 'd1d1d1d1d1d1d1d1'],
  [/TagProgramsByIdReauth$/, /(^|\.)apdus\[\d+\]$/, 'd2d2d2d2d2d2d2d2'],
  [/TagProgramsByIdResult$/, /(^|\.)responses\[\d+\]$/, 'e1e1e1e1e1e1e1e1'],
  [/TagProgramsByIdResult$/, /(^|\.)apdus\[\d+\]$/, 'e2e2e2e2e2e2e2e2'],
  // `prove` is sent only on the repeat that commits a rekey; the plain result leaves it out.
  [/TagProgramsByIdResult$/, /(^|\.)prove$/, OMIT],
  [/TagProgramsByIdAbort$/, /(^|\.)responses\[\d+\]$/, 'f1f1f1f1f1f1f1f1'],
  [/TagProgramsByIdAbort$/, /(^|\.)apdus\[\d+\]$/, 'f2f2f2f2f2f2f2f2'],
  [/TagPrograms/, /(^|\.)version$/, '04040404040404040404040404040404040404040404040404040404'],
  [
    /TagPrograms/,
    /(^|\.)sig$/,
    'abababababababababababababababababababababababababababababababababababababababababababababababababababababababab',
  ],
  [/TagPrograms/, /(^|\.)auth1$/, '5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a'],
  [/TagPrograms/, /(^|\.)transport$/, 'builtin'],
  [
    /TagJobsByIdKeyings$/,
    /(^|\.)version$/,
    '04040404040404040404040404040404040404040404040404040404',
  ],
  [
    /TagJobsByIdKeyings$/,
    /(^|\.)sig$/,
    'abababababababababababababababababababababababababababababababababababababababababababababababababababababababab',
  ],
  [/TagJobsByIdKeyings$/, /(^|\.)transport$/, 'builtin'],
  [/TagJobsByIdKeyings$/, /(^|\.)idem$/, 'keying-0001'],
  [/TagPrograms/, /(^|\.)idem$/, 'program-0001'],
  [/TagPrograms\w*Result$/, /(^|\.)state$/, 'programmed'],
  [/TagPrograms\w*Result$/, /(^|\.)refusal$/, null],
  // A Basic tag write (contracts/nfc-tag-writes.ts): the password is dummy hex.
  [/Tags?Writes/, /(^|\.)password\.pwd$/, '1a2b3c4d'],
  [/Tags?Writes/, /(^|\.)password\.pack$/, '5e6f'],
  [/Tags?Writes/, /previousPasswords\[\d+\]\.pwd$/, '1a2b3c4d'],
  [/Tags?Writes/, /previousPasswords\[\d+\]\.pack$/, '5e6f'],
  [/Tags?Writes/, /(^|\.)idem$/, 'write-0001'],
  // A retention sweep deletes what is older than the policy (retention/receipt-service.ts).
  [/^retention\./, /\.policyDays$/, 365],
  [/^retention\./, /\.cutoffAt$/, T.recent - 365 * 86_400_000],
  // Metrics: hourly buckets over the last day, each point at its hour.
  [/^metrics\./, /^\.bucketMs$/, 3_600_000],
  [
    /^metrics\./,
    /\.series\.\w+\[\d+\]\.t$/,
    (p: string) => T.now - 24 * 3_600_000 + Number(p.match(/\[(\d+)\]\.t$/)?.[1] ?? 0) * 3_600_000,
  ],
  // A Google service account (wallet-providers): an address at the issuer's own domain.
  [ANY, /\.serviceAccountEmail$/, 'wallet-issuer@example.com'],
  // The 2x and 3x images of an upload are PNGs like the 1x one.
  [ANY, /^\.(x2|x3)$/, PNG_1PX],
  // One org's migration moves its one account.
  [/^wallet-platform\..*Migrate/, /^\.(accounts|queued|migrated)$/, 1],
  [/^wallet-platform\..*Migrate/, /^\.pending$/, 0],
  // The audit log names actions as `<area>.<verb>` (web/lib/actions.ts); the everyday one issued Ada's pass.
  [/^audit\./, /\.items\[\d+\]\.action$/, 'pass.create'],
  [/^audit\./, /\.items\[\d+\]\.targetId$/, IDS.pass],
  // A staff user is Sam: one world record for the name and every email on it.
  [/^users\./, /(^|\.items\[\d+\])\.name$/, 'Sam Rivera'],
  [/^users\./, /\.(primaryEmail|email|emailClaim)$/, 'sam@example.com'],
  // A platform invitation's creator is named by its id; the name is optional.
  [ANY, /\.createdBy\.name$/, null],
  // An incident update's author is the signed-in admin; the example leaves it unnamed.
  [/^status\./, /\.postedBy(Label)?$/, null],
  // A sweep the receipt calls ok was verified against the policy (retention/receipt-service.ts).
  [/^retention\./, /\.verified$/, true],
  // The org is Northwind; an org object's id is the org's (orgs, brand, workspace).
  [/^(orgs|brand)\./, /^\.id$/, IDS.org],
  [/^(orgs|brand)\./, /\.personalOwner$/, null],
  // The signed-in person's own session and email are the current and primary ones.
  [/^me\./, /\.sessions?\b.*\.current$|^\.items\[0\]\.current$/, true],
  [/^me\.(getMeEmails|postMeEmailsByEmailPrimary)$/, /^\.items\[0\]\.primary$/, true],
  // A hold that is in force has not been released.
  [/^retention\./, /\.(releasedAt|releasedByLabel)$/, null],
  // The org's brand: its own name, and image sizes a Wallet pass takes at 3x (orgs/brand.ts).
  [ANY, /\.brand\.(name|email\.fromName)\.value$/, 'Northwind Climbing'],
  [ANY, /\.(logo|web|webLogo)(\.value)?\.w$/, 480],
  [ANY, /\.(logo|web|webLogo)(\.value)?\.h$/, 150],
  [ANY, /\.icon(\.value)?\.[wh]$/, 87],
  [/^(pass-setup|brand|orgs)\./, /\.templatesOwn$/, 0],
  [/^pass-setup\./, /(^|\.view)\.passCount$/, 128],
  // Channels: where a pass reaches holders, with a reason on each one that is off (contracts/channels.ts).
  [ANY, /\.effective$/, EFFECTIVE],
  [/^(me|passes|users)\./, /\.channels$/, EFFECTIVE],
  // An APNs push that went through has no reason (delivery/push.ts).
  [ANY, /\.lastPush\.ok$/, true],
  [ANY, /\.lastPush\.httpStatus$/, 200],
  [ANY, /\.lastPush\.reason$/, null],
  // A probe with a dummy token is healthy when Apple rejects the token, not the certificate (identities/apns-probe.ts).
  [/ApnsCheck$/, /^\.status$/, 400],
  [/ApnsCheck$/, /^\.reason$/, 'BadDeviceToken'],
  // Bulk runs: a done run has no code (passes/bulk-run-chunk.ts); a printable ticket code is `P` plus 26 base32.
  [/^passes\..*BulkRuns/, /(^|\.run)\.code$/, null],
  [/^passes\.postPassesByIdPrints$/, /^\.code$/, 'P7QK2XJ4MZ3TBWHN5RVC6DLE4A'],
  [/^passes\.postPassesBulk$/, /\.skipped\[\d+\]\.code$/, 'NO_RECIPIENT'],
  [/^passes\.postPassesBulkChannels$/, /\.skipped\[\d+\]\.code$/, 'RATE_LIMITED'],
  [/^passes\.postPassesBulkPrint$/, /\.skipped\[\d+\]\.code$/, 'PRINTING_OFF'],
  [
    /^passes\.postPassesBulkPrint$/,
    /\.skipped\[\d+\]\.reason$/,
    'Paper is off for Quickstart ticket',
  ],
  // Imports: what undo kept, and why (passes/import-undo-run.ts, import-remove.ts).
  [/^pass-imports\./, /\.kept\[\d+\]\.code$/, 'IMPORT_PASS_SCANNED'],
  [/^pass-imports\./, /\.skipped\[\d+\]\.code$/, 'IMPORT_PASS_CHANGED'],
  // Previews list only blocked patches (broadcasts/change-ops.ts) and failing samples (connections/preview.ts).
  [/^broadcasts\./, /\.blocked\[\d+\]\.code$/, 'NOT_A_DATE'],
  [/^connections\./, /\.samples\[\d+\]\.message$/, OMIT],
  [/^connections\./, /^\.detail$/, '3 rows. Columns: Booking ID, Name, Email, Plan, Valid until'],
  [ANY, /\.(connectorType|connector)$/, 'csv-url'],
  // An API key's recent calls: only a denied call carries a code (api-keys/repo-family.ts).
  [/^api-keys\./, /\.recent\[\d+\]\.code$/, null],
  // A provider check that passed has no code (wallet-providers/account-check.ts).
  [/ChecksByCheckId$/, /^\.code$/, null],
  [/^users\./, /\.identities\[\d+\]\.subject$/, 'c2a1f6e0-5b7d-4e3a-9f12-6d8b4a0e7c35'],
  [/^users\./, /\.identities\[\d+\]\.provider$/, 'pocketid'],
  [/^sandbox\./, /\.subject$/, 'Your Northwind Climbing pass'],
  [/^sandbox\./, /\.text$/, 'Your pass is ready. Friday Night Bouldering for Ada Example.'],
  // The admin's own words, where the field is free text.
  [/^webhooks\./, /(^|\.endpoint|\.items\[\d+\])\.description$/, 'Front-desk check-in sync'],
  [
    /^assistant\.postAssistantImages$/,
    /^\.data$/,
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4nGP4z8DwHwAFAAH/q842iQAAAABJRU5ErkJggg==',
  ],
  [/^templates\./, /\.report\.issues\[\d+\]\.code$/, 'IMAGE_DERIVED'],
  [/^templates\./, /\.report\.issues\[\d+\]\.message$/, 'icon@2x.png derived from the @3x image.'],
  [/^templates\./, /\.report\.issues\[\d+\]\.severity$/, 'warning'],
  [/^templates\./, /\.report\.issues\[\d+\]\.path$/, 'icon@2x.png'],
  [/^templates\./, /\.warnings\[\d+\]\.code$/, 'SLOT_UNUSED'],
  [
    /^templates\./,
    /\.warnings\[\d+\]\.message$/,
    'strip.png is not used by generic; left out of the pass.',
  ],
  [/^templates\./, /\.warnings\[\d+\]\.path$/, 'strip.png'],
  [/^templates\./, /\.warnings\[\d+\]\.severity$/, 'warning'],
  [/^templates\./, /\.(warnings|issues)\[\d+\]\.(params|fix)$/, OMIT],
  [/^assistant\./, /\.versions\[\d+\]\.prompt$/, 'Make the header copper'],
  // Setup checks: a pass-setup check carries its sentence (shared/copy/pass-setup.ts); a scanner setup check names a
  // copy key and its params (shared/scan-setup-checks.ts).
  [
    /^pass-setup\./,
    /\.checks$/,
    [
      {
        code: 'APPLE_SHARED_ID',
        level: 'info',
        area: 'channels',
        message: "Apple passes sign with PassBook's shared ID.",
        fix: { action: 'start_apple_managed' },
      },
    ],
  ],
  [
    /^scanners\./,
    /\.checks$/,
    [
      {
        code: 'NO_EXIT',
        level: 'warn',
        message: 'noExit',
        params: { place: 'Main hall' },
        door: 'door-1',
      },
    ],
  ],
  // `heldBy` names the level that holds a security value; other fields leave it out.
  [/^scanners\./, /(^|\.)groups\[\d+\](\.fields\[\d+\])?\.heldBy$/, OMIT],
  // Only a sample event carries `sample` (webhooks/payload.ts); a real one leaves it out.
  [/^(events|webhooks)\./, /(^|\.items\[\d+\]|\.payload)\.sample$/, OMIT],
  // A capture holds the body exactly as it would have been signed and sent (webhooks/payload.ts).
  [
    /^webhooks\./,
    /\.body$/,
    JSON.stringify({
      id: '0193a1b2-7c00-7000-8000-000000000033',
      type: 'pass.issued',
      apiVersion: '2026-12-01',
      createdAt: 1795570380000,
      orgId: '0193a1b2-7c00-7000-8000-0000000000a1',
      mode: 'live',
      pass: {
        id: '0193a1b2-7c00-7000-8000-0000000000c1',
        externalId: 'booking_8841',
        templateId: '0193a1b2-7c00-7000-8000-0000000000b1',
      },
      data: { version: 1, source: 'api' },
    }),
  ],
  // A statement: its period key is the month it bills, its hash is the sha256 of the rated inputs (billing/canonical.ts),
  // a line's meter is a usage meter, an invoice number is the provider's, a payment reference is the payer's, and a
  // statement's actions and invoice ref use the status words of billing/statement-machine.ts.
  [/^billing\.\w*PlatformBillingStatements/, /(^|\.)periodKey$/, '2028-01'],
  [
    /^billing\.\w*PlatformBillingStatements/,
    /(^|\.)ratingInputHash$/,
    '3f1c9a7be25d84106ac7e9b0d2f45a8c61e0b7d93a5c48f2e1d6b0a97c3e5f21',
  ],
  [/^billing\.\w*PlatformBillingStatements/, /(^|\.)lines\[\d+\]\.meter$/, 'emails'],
  [/^billing\.\w*PlatformBillingStatements/, /(^|\.)invoice\.number$/, 'NWC-2028-0001'],
  [/^billing\.\w*PlatformBillingStatements/, /(^|\.)payments\[\d+\]\.reference$/, 'Check 1042'],
  [/^billing\.\w*PlatformBillingStatements/, /(^|\.)actions\[\d+\]\.fromStatus$/, 'rated'],
  [/^billing\.\w*PlatformBillingStatements/, /(^|\.)actions\[\d+\]\.toStatus$/, 'approved'],
  [/^billing\.\w*PlatformBillingStatements/, /(^|\.)invoiceRef\.remoteStatus$/, 'open'],
];

/** A state change's own time: an archive answers with `archivedAt` set, a void with `voidedAt`. */
const STATE_TIME: [RegExp, RegExp][] = [
  [/Archive$/, /^archivedAt$/],
  [/Void$/, /^voidedAt$/],
  [/Close$/, /^closedAt$/],
  [/Revoke$/, /^revokedAt$/],
  [/Retire$/, /^(retiredAt|retireAt)$/],
  [/Disable$/, /^disabledAt$/],
  [/Remove$/, /^removedAt$/],
  [/End$/, /^endedAt$/],
  [/Lost$/, /^lostAt$/],
];
/** The time field an operation's state change sets, by the verb its name ends with. */
export const stateTimeKey = (op: string): RegExp | undefined =>
  STATE_TIME.find(([verb]) => verb.test(op.split('.')[1] ?? ''))?.[1];

/** Keys that hold a machine error code. */
export const ERROR_KEYS = /^(errorCode|lastErrorCode|syncErrorCode|error|lastError|pausedCode)$/;

/**
 * Codes the server stores on a record of the family, which no route returns as an HTTP error (a connector's failure, a
 * delivery's): connectors/types.ts, connections/webhook-process.ts, webhooks/deliver.ts, templates/upload.ts,
 * passes/bulk-run-chunk.ts.
 */
export const STORED_CODES: Partial<Record<Family, readonly string[]>> = {
  connections: [
    ...['AUTH', 'FORBIDDEN', 'RATE_LIMITED', 'UPSTREAM', 'TIMEOUT', 'INVALID_PAYLOAD', 'CONFIG'],
    ...['INTERNAL', 'RECORD_ERRORS', 'STALE_CONTEXT', 'RUN_LOST'],
    ...['WEBHOOK_UPSTREAM', 'WEBHOOK_TIMEOUT', 'WEBHOOK_AUTH', 'WEBHOOK_EFFECT_UNCERTAIN'],
    ...['WEBHOOK_DEAD_LETTER', 'WEBHOOK_STALE_CONTEXT', 'WEBHOOK_PAYLOAD_MISSING'],
  ],
  webhooks: [
    ...['UPSTREAM', 'TIMEOUT', 'REDIRECT_BLOCKED', 'RESPONSE_TOO_LARGE', 'UNSAFE_URL'],
    ...['SECRET_UNAVAILABLE', 'RATE_LIMITED', 'UNSUBSCRIBED', 'PASS_GONE', 'ENDPOINT_DISABLED'],
  ],
  templates: ['IMPORT_INVALID', 'IMPORT_FAILED', 'UPLOAD_MISSING', 'NOT_A_ZIP', 'ZIP_INVALID'],
  passes: ['BULK_RUN_STOPPED', 'BULK_RUN_STALLED', 'BULK_RUN_FAILED', 'PUSH_UNAVAILABLE'],
};

/** What a failed record of each family most often says, first match wins. */
const LIKELY: Record<Family, readonly string[]> = {
  scan: ['TAG_REQUEST_EXPIRED', 'SCANNER_OFFLINE'],
  passes: ['PUSH_UNAVAILABLE', 'PASS_CONFLICT'],
  templates: ['NOT_A_ZIP', 'TEMPLATE_CONTENT_CHANGED'],
  rollouts: ['PASS_CONFLICT'],
  imports: ['IMPORT_FILE_GONE', 'IMPORT_HEADER_TOO_LONG'],
  connections: ['WEBHOOK_UPSTREAM', 'UPSTREAM'],
  webhooks: ['UPSTREAM', 'TIMEOUT'],
  messages: ['IDENTITY_EXPIRED', 'MESSAGING_UNSUPPORTED'],
  org: ['ORG_EXPORT_RUNNING'],
  identities: ['IDENTITY_NOT_READY', 'APNS_BINDING_MANAGED'],
  status: ['UPSTREAM'],
};
/** Codes that say who may call, not what went wrong with a record. */
const CALLER =
  /^(FORBIDDEN|UNAUTHENTICATED|MISSING_SCOPE|INVALID_API_KEY|IDP_SIGN_IN_REQUIRED|ORG_\w+|RATE_LIMITED|VALIDATION|NOT_FOUND|IDEMPOTENCY_\w+|STEP_UP\w*|\w+_NOT_FOUND)$/;

// biome-ignore lint/suspicious/noExplicitAny: the OpenAPI document is untyped JSON here
type Doc = Record<string, any>;
const opCodes = new WeakMap<Doc, Map<string, string[]>>();
function codesByOp(doc: Doc): Map<string, string[]> {
  let map = opCodes.get(doc);
  if (map) return map;
  map = new Map();
  for (const item of Object.values<Doc>(doc.paths ?? {}))
    for (const op of Object.values<Doc>(item))
      if (op?.operationId) map.set(op.operationId, op['x-codes'] ?? []);
  opCodes.set(doc, map);
  return map;
}

/** The codes a record of this operation may carry: the operation's, its resource's other routes', and stored ones. */
export function allowedCodes(doc: Doc, op: string): Set<string> {
  const tag = op.split('.')[0];
  const out = new Set(STORED_CODES[familyOf(op)] ?? []);
  for (const [id, codes] of codesByOp(doc))
    if (id === op || id.split('.')[0] === tag) for (const c of codes) out.add(c);
  return out;
}

/** A code for a record that failed: the family's likely one where the operation can carry it, else its own first. */
export function errorCodeFor(doc: Doc, op: string): string {
  const allowed = allowedCodes(doc, op);
  const own = (codesByOp(doc).get(op) ?? []).filter((c) => !CALLER.test(c));
  return (
    LIKELY[familyOf(op)].find((c) => allowed.has(c)) ??
    own[0] ??
    [...allowed].find((c) => !CALLER.test(c)) ??
    'UPSTREAM'
  );
}

interface FieldCtx {
  op: string;
  request: boolean;
}

/**
 * The value a field takes in the world, or undefined to let the sampler decide. `OMIT` leaves an optional field out.
 * Error-code fields are empty on an everyday record; prose fields take their family's sentence.
 */
export function fieldValue(ctx: FieldCtx, key: string, path: string): unknown {
  for (const [op, at, value] of RULES)
    if (op.test(ctx.op) && at.test(path))
      return typeof value === 'function' ? (value as (p: string) => unknown)(path) : value;
  if (ERROR_KEYS.test(key)) return null;
  if (PROSE_KEYS.test(key)) return sentenceFor(ctx.op, key, path);
  return undefined;
}
