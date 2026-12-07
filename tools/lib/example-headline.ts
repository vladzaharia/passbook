// Examples written by hand for the operations people read first. The generator applies them over the sampled ones.
import { CONNECTION_FILE_EXAMPLES } from './example-connection-files.ts';
import { CONNECTION_PROBE_EXAMPLES } from './example-connection-probe.ts';
import { TICKET_INPUT } from './example-ticket.ts';
import {
  API,
  IDS,
  IMPORT_PLAN,
  KEY_PREFIX,
  keySecret,
  MEMBERS_CSV,
  NEW_KEY_PREFIX,
  PASS,
  T,
} from './example-world.ts';

const INCIDENT = {
  id: IDS.incident,
  title: 'Card scans slow at the front desk',
  note: 'Scans answer in 3 to 5 seconds. Investigating.',
  component: 'api',
  impact: 'degraded',
  status: 'investigating',
  startedAt: T.recent,
  updatedAt: T.recent,
  resolvedAt: null,
  titleEditedAt: null,
  audience: 'all',
  orgs: [],
  withdrawnAt: null,
  updates: [
    {
      id: '0193a1b2-7c00-7000-8000-a3f19c0e5b72',
      status: 'investigating',
      impact: 'degraded',
      body: 'A fix is live. Watching scan times.',
      postedAt: T.recent,
      editedAt: null,
      postedBy: null,
      postedByLabel: null,
    },
  ],
};

const create = {
  templateId: IDS.template,
  input: TICKET_INPUT,
  holderEmail: 'ada@example.com',
  externalId: 'booking_8841',
  sendEmail: true,
};

const importSource = { kind: 'file', name: 'members.csv', csv: MEMBERS_CSV };

const CLAIMS_VIEW = {
  claims: { passbook_tier: { type: 'text', value: 'gold' } },
  otherKeys: 2,
};
const CLAIMS_SET = { set: { passbook_tier: { type: 'text', value: 'gold' }, passbook_old: null } };
const CLAIMS_DONE = { set: ['passbook_tier'], removed: ['passbook_old'], dryRun: false };

const GROUP = {
  key: 'crew',
  kind: 'custom',
  name: 'passbook_g_crew',
  friendlyName: 'Front desk staff',
  members: 4,
  claims: ['passbook_tier'],
  otherClients: 1,
  flags: [],
  rules: 1,
  manual: 2,
};
const GROUP_DONE = { key: 'crew', dryRun: false };
const RULE = {
  id: '0193a1b2-7c00-7000-8000-0000000000d1',
  orgId: '0193a1b2-7c00-7000-8000-0000000000a1',
  orgRoles: ['org_admin'],
  createdAt: 1764000000000,
};
const MEMBER = {
  id: '0193a1b2-7c00-7000-8000-4e9c1a7b5d32',
  subject: 'b8e3f1c2-5d4a-4e7b-9c1d-2a3b4c5d6e7f',
  userId: '0193a1b2-7c00-7000-8000-0000000000b1',
  name: 'Ada Okafor',
  email: 'ada@example.com',
  source: 'manual',
  createdAt: 1764000000000,
};
const ADMIN_MEMBER = {
  subject: MEMBER.subject,
  userId: MEMBER.userId,
  name: MEMBER.name,
  email: MEMBER.email,
  pinned: false,
  source: 'passbook',
  createdAt: 1764000000000,
  pending: false,
};

/** `<operationId> <request|response>` to its example. */
/** Setup half done: the groups are placed, the app is not restricted yet, and the SCIM items wait for it. */
const SETUP_VIEW = {
  mode: 'live',
  items: [
    { key: 'binding', status: 'done' },
    { key: 'polaris_settings', status: 'done' },
    { key: 'client', status: 'done' },
    { key: 'groups', status: 'done', counts: { placed: 5, total: 5 } },
    {
      key: 'client_groups',
      status: 'needed',
      counts: { missing: 1, other: 0 },
      rows: [
        { key: 'console', state: 'allowed' },
        { key: 'support', state: 'needed' },
        { key: 'wallet_org_admins', state: 'allowed' },
      ],
    },
    { key: 'client_restricted', status: 'needed', reason: 'after:client_groups' },
    { key: 'scim_provider', status: 'needed', reason: 'after:client_restricted' },
    { key: 'write_mode', status: 'done', note: 'dry_run' },
  ],
};

export const HEADLINE: Record<string, unknown> = {
  'passes.getPassesByIdAgreements response': {
    items: [
      {
        id: '0193a1b2-7c00-7000-8000-b528d3211bad',
        agreementId: '0193a1b2-7c00-7000-8000-96de6adb966f',
        versionId: '0193a1b2-7c00-7000-8000-db0da45f3a42',
        version: 3,
        kind: 'waiver',
        title: 'Liability waiver',
        acceptedAt: 1795570500000,
        signerRole: 'guardian',
        typedName: 'Maya Okafor',
        minorName: 'Noa Okafor',
        hasSignature: true,
        current: false,
      },
    ],
  },
  'billing.getOrgsByIdBillingProjection response': {
    planId: 'admit-one',
    periodStart: 1_764_575_400_000,
    periodEnd: 1_767_253_800_000,
    lines: [
      { kind: 'plan', amountMinor: 3900 },
      { kind: 'extra', amountMinor: 14000, meter: 'emails', quantity: 70000 },
    ],
    totalMinor: 17900,
    extrasMinor: 14000,
    capMinor: 14900,
    percent: 93,
    paused: false,
  },
  'cli.postSessions request': {
    client: { name: 'passbook-cli', version: '0.2.0', os: 'macOS' },
    accountHint: IDS.user,
  },
  'cli.postSessions response': {
    deviceCode: 'q7Jm2vKcT9xWnB4eYhLsD1aZrUo8PfGiNtV3bX5yCkE',
    userCode: 'BCDF-GHJK',
    verificationUri: 'https://passbook.mobile/workbench/cli',
    expiresIn: 600,
    interval: 5,
  },
  'cli.postSessionsToken request': { deviceCode: 'q7Jm2vKcT9xWnB4eYhLsD1aZrUo8PfGiNtV3bX5yCkE' },
  'cli.postSessionsToken response': {
    token: 'pbcli_test_k3Qx9Zt2_Hn4vR8sLw1YcT6mPq0eUjXb5DgAoZ7iKfN',
    tokenId: IDS.user,
    orgId: IDS.org,
    context: { kind: 'sandbox', name: 'Dana Whitfield sandbox' },
    account: { id: IDS.user, name: 'Dana Whitfield', email: 'dana@example.com' },
    expiresAt: T.recent,
    origin: 'https://passbook.mobile',
  },
  'cli.postSessionsLookup request': { userCode: 'BCDF-GHJK' },
  'cli.postSessionsLookup response': {
    id: IDS.incident,
    client: { name: 'passbook-cli', version: '0.2.0', os: 'macOS' },
    startedAt: T.recent,
    startCountry: 'US',
    startCity: 'Seattle',
    mismatch: false,
    account: { id: IDS.user, name: 'Dana Whitfield', email: 'dana@example.com' },
    accountMismatch: false,
  },
  'polaris-setup.getPlatformIdpSetup response': SETUP_VIEW,
  'polaris-setup.postPlatformIdpSetup request': { dryRun: false, items: ['groups'] },
  'polaris-setup.postPlatformIdpScimTokenRotate request': { dryRun: false },
  'polaris-claims.getUsersByIdClaims response': CLAIMS_VIEW,
  'polaris-claims.patchUsersByIdClaims request': CLAIMS_SET,
  'polaris-claims.patchUsersByIdClaims response': CLAIMS_DONE,
  'polaris-claims.getPlatformIdpGroupsByKeyClaims response': CLAIMS_VIEW,
  'polaris-claims.patchPlatformIdpGroupsByKeyClaims request': CLAIMS_SET,
  'polaris-claims.patchPlatformIdpGroupsByKeyClaims response': CLAIMS_DONE,
  'polaris-groups.getPlatformIdpGroups response': { items: [GROUP], nextCursor: null },
  'polaris-groups.postPlatformIdpGroups request': {
    key: 'crew',
    friendlyName: 'Front desk staff',
    rules: [{ orgId: RULE.orgId, orgRoles: ['org_admin'] }],
  },
  'polaris-groups.postPlatformIdpGroups response': GROUP_DONE,
  'polaris-groups.postPlatformIdpGroupsEnsure request': { role: 'developer' },
  'polaris-groups.postPlatformIdpGroupsEnsure response': { key: 'developer', dryRun: false },
  'polaris-groups.patchPlatformIdpGroupsByKey request': { friendlyName: 'Front desk team' },
  'polaris-groups.patchPlatformIdpGroupsByKey response': GROUP_DONE,
  'polaris-groups.deletePlatformIdpGroupsByKey response': GROUP_DONE,
  'polaris-groups.getPlatformIdpGroupsByKeyRules response': { items: [RULE], nextCursor: null },
  'polaris-groups.postPlatformIdpGroupsByKeyRules request': {
    orgId: RULE.orgId,
    orgRoles: ['org_admin'],
  },
  'polaris-groups.postPlatformIdpGroupsByKeyRules response': RULE,
  'polaris-groups.getPlatformIdpGroupsByKeyMembers response': {
    items: [MEMBER],
    nextCursor: null,
  },
  'polaris-groups.getPlatformIdpGroupsPlatformAdminMembers response': {
    items: [ADMIN_MEMBER],
    nextCursor: null,
  },
  'polaris-groups.postPlatformIdpGroupsByKeyMembers request': { userId: MEMBER.userId },
  'polaris-groups.postPlatformIdpGroupsByKeyMembers response': MEMBER,
  'scan.postScanSignOut request': {
    idempotencyKey: '0193a1b2-7c00-7000-8000-0000000000aa',
    passId: '0193a1b2-7c00-7000-8000-0000000000c1',
    tag: 'returned',
  },
  'scan.postScanSignOut response': {
    passId: '0193a1b2-7c00-7000-8000-0000000000c1',
    stayMs: 1290,
    stillInside: 0,
    tag: 'returned',
  },
  'passes.postPasses request': create,
  'passes.postPasses response': {
    ...PASS,
    mode: 'test',
    subtitle: TICKET_INPUT.attendee,
    personalization: TICKET_INPUT,
    personalized: false,
    createdAt: T.now,
    modifiedAt: T.now,
    deviceCount: 0,
    registrations: 0,
    lastRefreshedAt: null,
    versions: PASS.versions.map((v) => ({ ...v, createdAt: T.now })),
    email: { outcome: 'queued', cap: 'org' },
  },
  'passes.patchPassesById request': {
    input: { endsAt: '2026-12-04T23:00:00-08:00' },
    notify: true,
  },
  'templates.postTemplatesByIdPreview request': { input: TICKET_INPUT },
  // No `version`: the template's active one, which is the reader's own, not one of the world's.
  'passes.postPassesBulkReissue request': { templateId: IDS.template },
  'templates.getTemplatesByIdReleasesImpact response': {
    fromVersion: '2',
    toVersion: '3',
    passes: { count: 128, capped: false },
    diff: {
      fields: [
        { label: 'Valid until', kind: 'changed', from: 'Dec 31, 2026', to: 'Mar 31, 2027' },
        { label: 'Visits', kind: 'added', from: null, to: '10' },
      ],
      images: [{ label: 'Logo', kind: 'changed', from: 'logo-v2.png', to: 'logo-v3.png' }],
      barcode: [],
      colors: [{ label: 'Background', kind: 'changed', from: '#0b2545', to: '#112a4a' }],
      links: [
        {
          label: 'Website',
          kind: 'changed',
          from: 'https://example.com/members',
          to: 'https://example.com/account',
        },
      ],
      strings: [],
      other: [],
    },
    more: { fields: 0, images: 0, barcode: 0, colors: 0, links: 0, strings: 0, other: 0 },
  },
  'nfc-keysets.postNfcKeysetsByIdImport request': {
    csv: 'uid,type,meta key,file key\n04A3B2C1D5E680,NTAG 424 DNA,00112233445566778899aabbccddeeff,ffeeddccbbaa99887766554433221100\n04A3B2C1D5E681,NTAG 424 DNA,00112233445566778899aabbccddee01,ffeeddccbbaa99887766554433221101\n04A3B2C1D5E682,NTAG 424 DNA,0123456789abcdef0123456789abcdef,ffeeddccbbaa99887766554433221102\n',
    dryRun: true,
  },
  'nfc-keysets.postNfcKeysetsByIdImport response': {
    dryRun: true,
    rows: 3,
    ok: 2,
    added: 0,
    problems: [{ line: 4, uid: '04A3B2C1D5E682', reason: 'weak_key' }],
    moreProblems: 0,
  },
  'status.getStatus response': {
    overall: 'verified',
    // The build deployed two days ago: its id and tag are its UTC date.
    build: { id: '2026-11-23.1', tag: 'v2026.11.23', timestamp: new Date(T.updated).toISOString() },
    components: [
      ['database', 'database', 'Database', 'verified', null],
      ['storage', 'storage', 'File storage', 'verified', null],
      ['queue', 'queue', 'Job queue', 'verified', null],
      ['workflows', 'workflow', 'Workflows', 'verified', null],
      ['identity', 'identity', 'Pass signing identity', 'verified', null],
      ['email', 'email', 'Email', 'configured', 'Sending as hello@example.com'],
      ['oidc', 'oidc', 'Sign-in', 'verified', null],
      ['connections', 'connection', 'Connections', 'not_in_use', null],
      ['cron', 'cron', 'Scheduled jobs', 'verified', 'Last run 2 minutes ago.'],
      ['build', 'build', 'Build', 'verified', null],
    ].map(([id, kind, label, state, detail]) => ({
      id,
      kind,
      label,
      state,
      detail,
      checkedAt: T.recent,
    })),
  },
  'status.getOrgsByIdNotices response': {
    items: [
      {
        id: IDS.incident,
        title: INCIDENT.title,
        note: INCIDENT.note,
        component: INCIDENT.component,
        impact: INCIDENT.impact,
        status: INCIDENT.status,
        startedAt: INCIDENT.startedAt,
        updatedAt: INCIDENT.updatedAt,
        resolvedAt: null,
        titleEditedAt: null,
        updates: INCIDENT.updates,
        audience: 'platform',
        dismissible: true,
        dismissed: false,
      },
    ],
  },
  'status.getStatusIncidents response': {
    items: [
      { ...INCIDENT, id: IDS.incident },
      {
        id: IDS.incident2,
        title: 'Wallet updates delayed',
        note: 'Apple push was slow for 20 minutes. Back to normal.',
        component: 'apple_push',
        impact: 'notice',
        status: 'resolved',
        startedAt: T.created,
        updatedAt: T.created + 20 * 60_000,
        resolvedAt: T.created + 20 * 60_000,
        titleEditedAt: null,
        audience: 'all',
        orgs: [],
        withdrawnAt: null,
        updates: [
          {
            ...INCIDENT.updates[0],
            id: '0193a1b2-7c00-7000-8000-d81e46b09a35',
            status: 'resolved',
            impact: 'notice',
          },
        ],
      },
    ],
    nextCursor: null,
  },
  'status.postStatusIncidents request': {
    title: INCIDENT.title,
    note: INCIDENT.note,
    component: 'api',
    impact: 'degraded',
  },
  'status.postStatusIncidents response': { ...INCIDENT, id: IDS.incident },
  'status.postStatusIncidentsByIdResolve response': {
    ...INCIDENT,
    id: IDS.incident,
    note: 'Fixed a slow query. Scans answer in under a second.',
    status: 'resolved',
    updatedAt: T.now,
    resolvedAt: T.now,
  },
  'pass-imports.postPassImports request': {
    templateId: IDS.template,
    source: importSource,
    mapping: 'auto',
  },
  ...CONNECTION_FILE_EXAMPLES,
  ...CONNECTION_PROBE_EXAMPLES,
};

/** `<operationId> requests`: named variants shown beside the main request. */
export const HEADLINE_VARIANTS: Record<string, Record<string, unknown>> = {
  'pass-imports.postPassImports': {
    'Auto mapping': { templateId: IDS.template, source: importSource, mapping: 'auto' },
    'Your own mapping': { templateId: IDS.template, source: importSource, plan: IMPORT_PLAN },
  },
};

export const API_BASE = API;

type Obj = Record<string, unknown>;
/** A rotation answers with the new key (new id, prefix and secret) and the old one, now retiring. */
export function rotateAnswer(v: Obj): Obj {
  const key = (v.key ?? {}) as Obj;
  const previous = (v.previous ?? {}) as Obj;
  return {
    ...v,
    key: {
      ...key,
      id: IDS.key2,
      prefix: NEW_KEY_PREFIX,
      secretPrefix: `pb_test_${NEW_KEY_PREFIX}`,
      secret: keySecret(NEW_KEY_PREFIX),
      rotatedFrom: IDS.key,
      lastUsedAt: null,
      createdAt: T.now,
    },
    previous: {
      ...previous,
      id: IDS.key,
      prefix: KEY_PREFIX,
      secretPrefix: `pb_test_${KEY_PREFIX}`,
      // The rotation's overlap: the old secret works for the 24 hours the request asked for.
      retireAt: T.now + 24 * 3_600_000,
    },
  };
}

export const ROTATIONS = new Set([
  'api-keys.postApiKeysByIdRotate',
  'api-keys.postApiKeysMeRotate',
]);
