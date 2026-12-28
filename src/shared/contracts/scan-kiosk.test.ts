import { describe, expect, it } from 'vitest';
import { KIOSK_COPY } from '../copy/scan-kiosk.ts';
import { GuestCodeInputSchema } from './guest-codes.ts';
import { ScanActRequestSchema } from './scan-act.ts';
import { AgreementAcceptanceInputSchema } from './scan-agreements.ts';
import {
  ScanHelpRaiseResponseSchema,
  ScanHelpRaiseSchema,
  ScanHelpRequestSchema,
} from './scan-help.ts';
import { KioskHostResultSchema, ScanHostCreateSchema } from './scan-hosts.ts';
import {
  KioskConfigReadSchema,
  KioskConfigSchema,
  KioskDeviceSettingsSchema,
  KioskHeartbeatSchema,
  KioskPatchSchema,
  KioskViewSchema,
  KioskWalkInSchema,
} from './scan-kiosk.ts';
import {
  KIOSK_ALLOWED_ENDPOINTS,
  KioskBatchRequestSchema,
  KioskBatchResultSchema,
  KioskHelpRaiseSchema,
  KioskHelpViewSchema,
  KioskLiveSnapshotSchema,
  KioskRosterSchema,
  KioskScanSchema,
  KioskStaffLookupResultSchema,
} from './scan-kiosk-api.ts';
import {
  KioskApprovalSchema,
  KioskApprovePinSchema,
  KioskApproveSchema,
} from './scan-kiosk-approval.ts';
import {
  ScanBatchRequestSchema,
  ScanBatchResultSchema,
  ScanLookupResultSchema,
  ScanRosterSchema,
} from './scan-session.ts';

const settings = {
  entries: { pass: true, findMe: false, code: false, walkIn: false, leaving: false },
  findMeKinds: [],
  direction: 'in',
  hours: null,
  staffedHours: null,
  idle: { warnS: 20, resetS: 30 },
  help: { unstaffedText: 'Ask at the desk' },
  walkIn: null,
  kioskExitRole: 'desk',
  kioskOverrideRole: 'door',
  network: { cidrs: [] },
  signatureRetentionDays: null,
  presetId: null,
};
const week = { mon: ['09:00-17:00'] };
const config = {
  name: 'Kiosk 1',
  mode: 'live',
  timeZone: 'America/Los_Angeles',
  configEpoch: 3,
  entries: { pass: true, findMe: true, code: true, walkIn: true, leaving: false },
  findMeKinds: ['name_phone', 'email'],
  direction: 'in',
  hours: week,
  staffedHours: null,
  idle: { warnS: 20, resetS: 30 },
  help: { unstaffedText: 'Call (206) 555-0142' },
  walkIn: {
    fields: [
      { key: 'firstName', required: true },
      { key: 'email', required: true },
    ],
    handoff: 'both',
    agreements: [
      {
        agreementId: 'a1',
        versionId: 'v1',
        kind: 'waiver',
        title: 'Waiver',
        body: 'Words.',
        minors: 'guardian',
      },
    ],
  },
  hostPicker: true,
  helpConnected: false,
  nfcReader: { use: false, model: 'any', connection: 'auto' },
  sound: false,
  readerEpoch: 0,
  type: 'kiosk',
  view: { type: 'kiosk', suspended: { key: 'scanning.selfCheckIn', includedFrom: 'standard' } },
};

/** Every path the projection may carry. A new field fails this test until a reviewer adds it here. */
const ALLOWED = new Set([
  'name',
  'mode',
  'timeZone',
  'configEpoch',
  'entries',
  'entries.pass',
  'entries.findMe',
  'entries.code',
  'entries.walkIn',
  'entries.leaving',
  'findMeKinds',
  'findMeKinds[]',
  'direction',
  'hours',
  'hours.mon',
  'hours.mon[]',
  'staffedHours',
  'idle',
  'idle.warnS',
  'idle.resetS',
  'help',
  'help.unstaffedText',
  'walkIn',
  'walkIn.fields',
  'walkIn.fields[]',
  'walkIn.fields[].key',
  'walkIn.fields[].required',
  'walkIn.handoff',
  'walkIn.agreements',
  'walkIn.agreements[]',
  'walkIn.agreements[].agreementId',
  'walkIn.agreements[].versionId',
  'walkIn.agreements[].kind',
  'walkIn.agreements[].title',
  'walkIn.agreements[].body',
  'walkIn.agreements[].minors',
  'hostPicker',
  'helpConnected',
  'nfcReader',
  'nfcReader.use',
  'nfcReader.model',
  'nfcReader.connection',
  'sound',
  'brightness',
  'readerEpoch',
  // What the Accepted here and How to scan modules show: art by sha, never a template id.
  'screen',
  'screen.rev',
  'screen.media',
  'screen.passes',
  'screen.passes[]',
  'screen.passes[].key',
  'screen.passes[].name',
  'screen.passes[].style',
  'screen.passes[].colors',
  'screen.passes[].colors.bg',
  'screen.passes[].colors.fg',
  'screen.passes[].colors.label',
  'screen.passes[].art',
  'screen.passes[].art.logo',
  'screen.passes[].art.strip',
  'screen.passes[].art.background',
  'screen.passes[].art.icon',
  'screen.passes[].art.logoText',
  'screen.liveCodeMark',
  'screen.marks',
  'screen.marks[]',
  'screen.more',
  'screen.ways',
  'screen.media[]',
  'screen.ways[]',
  // The device type and what it shows (device type switch, T1): a type name and a plan key, no person.
  'type',
  'view',
  'view.type',
  'view.suspended',
  'view.suspended.key',
  'view.suspended.includedFrom',
  // The Lobby's Accepted here and How to scan: forms, pass looks and opaque per-session keys; no template id, count or person.
  'screen',
  'screen.rev',
  'screen.media',
  'screen.media[]',
  'screen.passes',
  'screen.passes[]',
  'screen.passes[].key',
  'screen.passes[].name',
  'screen.passes[].style',
  'screen.passes[].colors',
  'screen.passes[].colors.bg',
  'screen.passes[].colors.fg',
  'screen.passes[].colors.label',
  'screen.passes[].art',
  'screen.passes[].art.logo',
  'screen.passes[].art.strip',
  'screen.passes[].art.background',
  'screen.passes[].art.icon',
  'screen.passes[].art.logoText',
  'screen.more',
  'screen.ways',
  'screen.ways[]',
  'screen.liveCodeMark',
  'screen.marks',
  'screen.marks[]',
]);

function paths(value: unknown, prefix = ''): string[] {
  if (Array.isArray(value))
    return [`${prefix}[]`, ...value.flatMap((v) => paths(v, `${prefix}[]`))];
  if (value && typeof value === 'object') {
    return Object.entries(value).flatMap(([k, v]) => {
      const p = prefix ? `${prefix}.${k}` : k;
      return [p, ...paths(v, p)];
    });
  }
  return [];
}
const strays = (c: unknown) => paths(c).filter((p) => !ALLOWED.has(p));

describe('KioskConfigReadSchema', () => {
  it('drops unknown keys, top level and in the walk-in block, where the strict form refuses', () => {
    const extra = {
      ...config,
      future: 1,
      ...(config.walkIn ? { walkIn: { ...config.walkIn, future: 1 } } : {}),
    };
    expect(KioskConfigSchema.safeParse(extra).success).toBe(false);
    expect(KioskConfigReadSchema.parse(extra)).toEqual(KioskConfigSchema.parse(config));
  });
});

describe('KioskConfigSchema, the privacy boundary', () => {
  it('parses a projection whose every path is on the allow-list', () => {
    const parsed = KioskConfigSchema.parse(config);
    expect(strays(parsed)).toEqual([]);
    expect(paths(parsed).filter((p) => !p.includes('[]') || ALLOWED.has(p))).not.toHaveLength(0);
  });
  it.each([
    ['a staff name', { staffName: 'Sam Rivera' }],
    ['a reason code', { reason: 'capacity_full' }],
    ['a member email', { email: 'a@b.co' }],
    ['the CIDR list', { network: { cidrs: ['10.0.0.0/8'] } }],
    ['the roles', { kioskExitRole: 'desk' }],
    ['the retention', { signatureRetentionDays: 30 }],
    ['the template id', { templateId: 't1' }],
  ])('refuses %s', (_label, extra) => {
    expect(KioskConfigSchema.safeParse({ ...config, ...extra }).success).toBe(false);
    expect(strays({ ...config, ...extra })).not.toEqual([]);
  });
  it('keeps no template id: accepted passes come only as ScreenInfo, with no id of any kind', () => {
    const screen = {
      rev: '0123456789abcdef',
      media: ['wallet'],
      passes: [
        {
          key: 'a1b2a1b2a1b2a1b2',
          name: 'Day pass',
          style: 'generic',
          colors: { bg: '#112233', fg: '#ffffff', label: '#cccccc' },
          art: { logo: null, strip: null, background: null, icon: null, logoText: null },
        },
      ],
      more: 0,
      ways: ['camera'],
      marks: [],
    };
    const parsed = KioskConfigSchema.parse({ ...config, screen });
    expect(strays(parsed)).toEqual([]);
    // The client read form drops what it does not know, so a template id never survives a parse.
    const withId = {
      ...screen,
      templateId: 't1',
      passes: [{ ...screen.passes[0], templateId: 't1' }],
    };
    const dropped = KioskConfigSchema.parse({ ...config, screen: withId });
    expect(JSON.stringify(dropped)).not.toContain('templateId');
  });
  it('refuses an extra field nested in the walk-in or an agreement', () => {
    const agreement = { ...config.walkIn.agreements[0], acceptedBy: 'Sam' };
    expect(
      KioskConfigSchema.safeParse({
        ...config,
        walkIn: { ...config.walkIn, agreements: [agreement] },
      }).success,
    ).toBe(false);
    expect(
      KioskConfigSchema.safeParse({ ...config, walkIn: { ...config.walkIn, templateId: 't' } })
        .success,
    ).toBe(false);
  });
});

describe('KioskViewSchema', () => {
  it('takes the shown fields only', () => {
    expect(
      KioskViewSchema.safeParse({
        screen: 'welcome',
        greet: 'Dana',
        card: { band: 'in' },
      }).success,
    ).toBe(true);
    for (const extra of [{ reason: 'expired' }, { passId: 'p' }, { count: 4 }, { staff: 'Sam' }]) {
      expect(KioskViewSchema.safeParse({ screen: 'see_desk', ...extra }).success).toBe(false);
    }
  });
  it('limits a receipt offer to a clean arrival', () => {
    const arrival = {
      screen: 'welcome',
      card: { band: 'in' },
      receiptOffer: true,
      receiptLocator: 'a'.repeat(32),
    };
    expect(KioskViewSchema.safeParse(arrival).success).toBe(true);
    for (const extra of [
      { screen: 'goodbye' },
      { screen: 'see_desk' },
      { receiptOffer: false },
      { receiptOffer: undefined },
      { receiptLocator: undefined },
      { receiptLocator: 'invalid' },
      { card: { band: 'out' } },
      { maskedEmail: 'a***@example.test' },
      { handoff: { id: 'x', url: 'https://example.test/claim', expiresAt: 1 } },
    ])
      expect(KioskViewSchema.safeParse({ ...arrival, ...extra }).success).toBe(false);
  });
  it('shows at most 4 rows and no sub', () => {
    const row = { handle: 'h', firstName: 'Dana', serialTail: '42' };
    expect(KioskViewSchema.safeParse({ screen: 'choose', rows: Array(5).fill(row) }).success).toBe(
      false,
    );
    expect(KioskViewSchema.safeParse({ screen: 'choose', rows: [row] }).success).toBe(true);
    expect(KioskViewSchema.safeParse({ screen: 'see_desk', sub: 'capacity_full' }).success).toBe(
      false,
    );
    expect(KioskViewSchema.safeParse({ screen: 'see_desk', subWhen: '6 PM' }).success).toBe(false);
  });
  it('carries no free text: serial, host, email and handoff are constrained', () => {
    const row = { handle: 'h', firstName: 'Dana' };
    const bad = [
      { screen: 'choose', rows: [{ ...row, serialTail: 'ab' }] },
      { screen: 'choose', rows: [{ ...row, hint: 'Pass ••42', serialTail: '42' }] },
      { screen: 'code', hostName: 'a\nb' },
      { screen: 'welcome', maskedEmail: 'anna@gmail.com' },
      { screen: 'welcome', card: { label: 'Dana Smith', band: 'in' } },
      { screen: 'welcome', handoff: { id: 'h', url: 'javascript:1', expiresAt: 1 } },
      { screen: 'welcome', handoff: { url: 'https://x.test/h/t', expiresAt: 1 } },
    ];
    for (const view of bad) expect(KioskViewSchema.safeParse(view).success).toBe(false);
    const good = {
      screen: 'welcome',
      hostName: 'Sam',
      maskedEmail: 'a•••@g•••.com',
      card: { band: 'in' },
      handoff: { id: 'h1', url: 'https://x.test/h/t', expiresAt: 1 },
    };
    expect(KioskViewSchema.safeParse(good).success).toBe(true);
  });
  it('has no sub copy and the help lines follow K-D20', () => {
    expect(JSON.stringify(KIOSK_COPY)).not.toContain('Your plan opens');
    expect(KIOSK_COPY.help.coming).toBe("Someone's coming.");
    expect('call' in KIOSK_COPY.help).toBe(false);
  });
});

describe('kiosk request and response schemas', () => {
  it('scan takes camera, hid or nfc only', () => {
    expect(KioskScanSchema.safeParse({ code: 'x', method: 'hid' }).success).toBe(true);
    expect(KioskScanSchema.safeParse({ code: 'x', method: 'manual' }).success).toBe(false);
    expect(KioskScanSchema.safeParse({ code: 'x', method: 'nfc', passId: 'p' }).success).toBe(
      false,
    );
  });
  it('help raise is a kiosk topic and nothing else', () => {
    expect(
      KioskHelpRaiseSchema.safeParse({ topic: 'kiosk_help', idempotencyKey: 'k' }).success,
    ).toBe(true);
    expect(
      KioskHelpRaiseSchema.safeParse({ topic: 'kiosk_admit', scanId: 's', idempotencyKey: 'k' })
        .success,
    ).toBe(true);
    for (const body of [
      { topic: 'act', idempotencyKey: 'k' },
      { topic: 'kiosk_admit', idempotencyKey: 'k' },
      { topic: 'kiosk_help', idempotencyKey: 'k', act: { code: 'x', method: 'manual' } },
      { topic: 'kiosk_admit', scanId: 's', passId: 'p', idempotencyKey: 'k' },
    ])
      expect(KioskHelpRaiseSchema.safeParse(body).success).toBe(false);
  });
  it('help view has no ids of staff, pass, reason or responders', () => {
    const view = { id: 'h', state: 'open', expiresAt: 1, onTheWay: false };
    expect(KioskHelpViewSchema.safeParse(view).success).toBe(true);
    for (const extra of [
      { passId: 'p' },
      { reasonCode: 'r' },
      { responders: 2 },
      { denyReason: 'x' },
    ])
      expect(KioskHelpViewSchema.safeParse({ ...view, ...extra }).success).toBe(false);
  });
  it('email is validated and normalized', () => {
    const detail = { firstName: 'Dana', lastName: 'Lee', email: ' Dana@Example.COM ' };
    const walk = { details: detail, acceptances: [], idempotencyKey: 'abcdefgh' };
    expect(KioskWalkInSchema.parse(walk).details.email).toBe('dana@example.com');
    expect(
      KioskWalkInSchema.safeParse({ ...walk, details: { ...detail, email: 'nope' } }).success,
    ).toBe(false);
  });
  it('staff lookup returns handles and initials only', () => {
    const item = { handle: 'h', firstName: 'Dana', lastInitial: 'L', serialTail: '42' };
    expect(KioskStaffLookupResultSchema.safeParse({ items: [item] }).success).toBe(true);
    expect(
      KioskStaffLookupResultSchema.safeParse({ items: [{ ...item, email: 'a@b.co' }] }).success,
    ).toBe(false);
  });
  it('batch and roster are strict', () => {
    const item = {
      idempotencyKey: '0193a1b2-7c00-7000-8000-0000000000aa',
      code: 'x',
      method: 'nfc',
      clientTs: 1,
    };
    expect(KioskBatchRequestSchema.safeParse({ items: [item] }).success).toBe(true);
    expect(
      KioskBatchRequestSchema.safeParse({ items: [{ ...item, override: true }] }).success,
    ).toBe(false);
    expect(
      KioskBatchRequestSchema.safeParse({ items: [{ ...item, method: 'manual' }] }).success,
    ).toBe(false);
    expect(
      KioskBatchResultSchema.safeParse({
        items: [{ idempotencyKey: item.idempotencyKey, synced: true, outcome: 'ok' }],
      }).success,
    ).toBe(false);
    const entry = { h: 'a'.repeat(32), status: 'active', state: null };
    const roster = { entries: [entry], cursor: null, asOf: 1, validUntil: 2 };
    expect(KioskRosterSchema.safeParse(roster).success).toBe(true);
    expect(
      KioskRosterSchema.safeParse({ ...roster, entries: [{ ...entry, g: '1' }] }).success,
    ).toBe(false);
  });
});

describe('KioskPatchSchema', () => {
  it('leaves nfcReader alone when the PATCH omits it', () => {
    const parsed = KioskPatchSchema.parse({ kiosk: { direction: 'both' } });
    expect(parsed.kiosk).toEqual({ direction: 'both' });
    expect('nfcReader' in parsed.kiosk).toBe(false);
  });
  it('still validates nfcReader when sent', () => {
    expect(
      KioskPatchSchema.parse({
        kiosk: { nfcReader: { use: true, model: 'any', connection: 'auto' } },
      }).kiosk.nfcReader?.use,
    ).toBe(true);
    expect(KioskPatchSchema.safeParse({ kiosk: { nfcReader: { use: 'yes' } } }).success).toBe(
      false,
    );
  });
});

/** A new field or route fails here until a reviewer updates the snapshot on purpose. */
describe('kiosk shape snapshots', () => {
  const keys = (schema: { shape: Record<string, unknown> }) => Object.keys(schema.shape).sort();
  it('view, config, help and device bodies keep their keys', () => {
    expect(keys(KioskViewSchema)).toEqual([
      'approval',
      'card',
      'greet',
      'handoff',
      'hostName',
      'hostNotified',
      'maskedEmail',
      'overridable',
      'receiptLocator',
      'receiptOffer',
      'reward',
      'room',
      'rows',
      'screen',
      'staffNote',
    ]);
    expect(keys(KioskApprovalSchema)).toEqual(['expiresAt', 'grant', 'guest', 'needsPin', 'staff']);
    expect(keys(KioskConfigSchema)).toEqual([
      'brightness',
      'configEpoch',
      'direction',
      'entries',
      'findMeKinds',
      'help',
      'helpConnected',
      'hostPicker',
      'hours',
      'idle',
      'mode',
      'name',
      'nfcReader',
      'readerEpoch',
      'screen',
      'sound',
      'staffedHours',
      'timeZone',
      'type',
      'view',
      'walkIn',
    ]);
    expect(keys(KioskHelpViewSchema)).toEqual(['expiresAt', 'handle', 'id', 'onTheWay', 'state']);
    expect(keys(KioskScanSchema)).toEqual(['approves', 'code', 'method', 'scanId']);
    expect(keys(KioskStaffLookupResultSchema)).toEqual(['items']);
    expect(keys(KioskRosterSchema)).toEqual(['asOf', 'cursor', 'entries', 'sig', 'validUntil']);
    expect(keys(KioskLiveSnapshotSchema)).toEqual(['cursor', 'events']);
    expect(keys(KioskViewSchema.shape.rows.unwrap().element)).toEqual([
      'firstName',
      'handle',
      'serialTail',
    ]);
    expect(keys(KioskViewSchema.shape.handoff.unwrap())).toEqual(['expiresAt', 'id', 'url']);
  });
  it('the allow-list is exactly these routes, each on kiosk schemas', () => {
    expect(KIOSK_ALLOWED_ENDPOINTS.map((e) => `${e.method} ${e.path}`)).toEqual([
      'GET /scan/kiosk/config',
      'POST /scan/kiosk/heartbeat',
      'POST /scan',
      'POST /scan/profile-checks',
      'POST /scan/profile-checks/{id}/customer',
      'POST /scan/kiosk/lookup',
      'POST /scan/kiosk/code',
      'POST /scan/kiosk/confirm',
      'GET /scan/kiosk/hosts',
      'POST /scan/kiosk/walk-in',
      'POST /scan/kiosk/handoff/{id}/revoke',
      'GET /scan/kiosk/roster',
      'POST /scan/kiosk/batch',
      'GET /scan/kiosk/live',
      'POST /scan/staff',
      'DELETE /scan/staff',
      'POST /scan/staff/badge',
      'POST /scan/staff/badge/pin',
      'POST /scan/kiosk/approve/pin',
      'POST /scan/kiosk/approve',
      'GET /scan/device/type',
      'POST /scan/device',
      'POST /scan/kiosk/staff/lookup',
      'POST /scan/kiosk/staff/profile-presentations/intent',
      'POST /scan/kiosk/staff/profile-presentations',
      'POST /scan/kiosk/staff/profile-presentations/status',
      'POST /scan/kiosk/staff/profile-presentations/cancel',
      'POST /scan/kiosk/staff/profile-desk/card-only/preview',
      'POST /scan/kiosk/staff/profile-desk/card-only/save',
      'POST /scan/kiosk/staff/profile-desk/card-only/view',
      'POST /scan/kiosk/staff/profile-desk/card-only/outcome',
      'POST /scan/kiosk/staff/profile-desk/challenge/cancel',
      'POST /scan/kiosk/staff/profile-desk/cancel',
      'POST /scan/kiosk/staff/profile-desk/resolve',
      'POST /scan/kiosk/staff/profile-desk/admit',
      'POST /scan/kiosk/staff/profile-desk/open',
      'POST /scan/kiosk/staff/profile-desk/challenge',
      'POST /scan/kiosk/staff/profile-attempt/action',
      'POST /scan/kiosk/staff/admit',
      'POST /scan/kiosk/staff/pause',
      'POST /scan/kiosk/staff/resume',
      'POST /scan/kiosk/staff/exit',
      'POST /scan/help',
      'POST /scan/help/{id}/cancel',
      'GET /scan/help/{id}',
    ]);
    const staff = [
      ScanActRequestSchema,
      ScanHelpRaiseSchema,
      ScanHelpRequestSchema,
      ScanHelpRaiseResponseSchema,
      ScanLookupResultSchema,
      ScanRosterSchema,
      ScanBatchRequestSchema,
      ScanBatchResultSchema,
    ];
    for (const e of KIOSK_ALLOWED_ENDPOINTS)
      for (const schema of [e.request, e.response]) if (schema) expect(staff).not.toContain(schema);
  });
});

describe('KioskHeartbeatSchema', () => {
  it('takes battery and the reader without reportedAt', () => {
    const reader = {
      state: 'ready',
      model: 'acr1555u',
      transport: 'bluetooth',
      pinned: true,
      pinnedBy: 'staffMenu',
      label: null,
      firmware: null,
      battery: { percent: 20, low: true, charging: false },
      code: null,
    };
    const body = {
      screen: 'home',
      camera: 'available',
      battery: { pct: 80, charging: true },
      nfcReader: reader,
    };
    expect(KioskHeartbeatSchema.safeParse(body).success).toBe(true);
    expect(
      KioskHeartbeatSchema.safeParse({ ...body, nfcReader: { ...reader, reportedAt: 1 } }).success,
    ).toBe(false);
    expect(KioskHeartbeatSchema.safeParse({ screen: 'locked', camera: 'unknown' }).success).toBe(
      true,
    );
  });
});

describe('kiosk endpoints and codes', () => {
  it('allows no reach, claim, list or device route', () => {
    const paths = KIOSK_ALLOWED_ENDPOINTS.map((e) => e.path);
    expect(paths.some((p) => p.startsWith('/scan/devices'))).toBe(false);
    expect(
      KIOSK_ALLOWED_ENDPOINTS.find((e) => e.method === 'GET' && e.path === '/scan/help'),
    ).toBeUndefined();
  });
  it('reads a guest code with look-alikes and spaces', () => {
    expect(GuestCodeInputSchema.parse(' h6k-3 4v5j ')).toBe('H6K3 4V5J');
    expect(GuestCodeInputSchema.safeParse('H6K3').success).toBe(false);
    expect(GuestCodeInputSchema.safeParse('H6K3 4V5O').success).toBe(false);
  });
});

describe('hosts and agreements', () => {
  it('sends the kiosk a host id and name, never an email, at most 5', () => {
    const host = { id: 'h1', displayName: 'Sam' };
    expect(KioskHostResultSchema.safeParse({ items: [host] }).success).toBe(true);
    expect(
      KioskHostResultSchema.safeParse({ items: [{ ...host, email: 'sam@b.co' }] }).success,
    ).toBe(false);
    expect(KioskHostResultSchema.safeParse({ items: Array(6).fill(host) }).success).toBe(false);
    expect(ScanHostCreateSchema.parse({ displayName: 'Sam', email: 'Sam@B.co' })).toMatchObject({
      email: 'sam@b.co',
      notify: true,
    });
  });
  it('names the minor only for a guardian', () => {
    const a = { versionId: 'v1', typedName: 'Pat', signature: 'iVBORw0KGgo=' };
    expect(AgreementAcceptanceInputSchema.safeParse({ ...a, signerRole: 'self' }).success).toBe(
      true,
    );
    expect(AgreementAcceptanceInputSchema.safeParse({ ...a, signerRole: 'guardian' }).success).toBe(
      false,
    );
    expect(
      AgreementAcceptanceInputSchema.safeParse({ ...a, signerRole: 'guardian', minorName: 'Kit' })
        .success,
    ).toBe(true);
    expect(
      AgreementAcceptanceInputSchema.safeParse({ ...a, signerRole: 'self', minorName: 'Kit' })
        .success,
    ).toBe(false);
  });
});

describe('kiosk reader default', () => {
  it('is off until the admin turns it on', () => {
    const parsed = KioskDeviceSettingsSchema.parse({ ...settings });
    expect(parsed.nfcReader.use).toBe(false);
  });
});

describe('kiosk sound', () => {
  it('is off until the admin turns it on', () => {
    expect(KioskDeviceSettingsSchema.parse({ ...settings }).sound).toBe(false);
  });
  it('is left alone when the PATCH omits it, and validated when sent', () => {
    expect('sound' in KioskPatchSchema.parse({ kiosk: { direction: 'both' } }).kiosk).toBe(false);
    expect(KioskPatchSchema.parse({ kiosk: { sound: true } }).kiosk.sound).toBe(true);
    expect(KioskPatchSchema.safeParse({ kiosk: { sound: 'yes' } }).success).toBe(false);
  });
});

describe('kiosk brightness', () => {
  it('is optional on the settings and the PATCH', () => {
    expect(KioskDeviceSettingsSchema.parse({ ...settings }).brightness).toBeUndefined();
    expect('brightness' in KioskPatchSchema.parse({ kiosk: { direction: 'both' } }).kiosk).toBe(
      false,
    );
  });
  it('validates the levels, the order and the sleep windows', () => {
    const patch = (brightness: unknown) => KioskPatchSchema.safeParse({ kiosk: { brightness } });
    expect(patch({ mode: 'auto', ready: 80, idle: 30, idleAfterMin: 5 }).success).toBe(true);
    expect(patch({ ready: 40, idle: 60 }).success).toBe(false);
    expect(patch({ ready: 3 }).success).toBe(false);
    expect(patch({ mode: 'bright' }).success).toBe(false);
    expect(patch({ sleep: [{ days: [1, 2], from: '22:00', to: '06:00' }] }).success).toBe(true);
    expect(patch({ sleep: [{ days: [1], from: '22:00', to: '22:00' }] }).success).toBe(false);
    expect(patch({ extra: 1 }).success).toBe(false);
  });
  it('reads an unreadable blob as absent on the client', () => {
    const read = KioskConfigReadSchema.shape.brightness;
    expect(read.parse({ mode: 'fixed', fixed: 50, ready: 'x' })).toEqual({
      mode: 'fixed',
      fixed: 50,
    });
    expect(read.parse('nope')).toBeUndefined();
  });
});

describe('kiosk approval grant', () => {
  const grant = '0190a1b2-c3d4-7e5f-8a9b-0c1d2e3f4a5b';
  it('keeps the optional approves field off a plain scan', () => {
    const base = { code: 'abc', method: 'camera' as const };
    expect(KioskScanSchema.safeParse(base).success).toBe(true);
    expect(KioskScanSchema.safeParse({ ...base, approves: grant }).success).toBe(true);
    expect(KioskScanSchema.safeParse({ ...base, approves: '' }).success).toBe(false);
  });
  it('validates the grant bodies strictly', () => {
    expect(KioskApproveSchema.safeParse({ grant }).success).toBe(true);
    expect(KioskApproveSchema.safeParse({ grant, extra: 1 }).success).toBe(false);
    expect(KioskApprovePinSchema.safeParse({ grant, pin: '123456' }).success).toBe(true);
    expect(KioskApprovePinSchema.safeParse({ grant }).success).toBe(false);
  });
  it('carries only the minimum in an approval view', () => {
    const approval = {
      grant,
      expiresAt: 1000,
      staff: { name: 'Jamie K.' },
      guest: { name: 'Sam P.', passType: 'Member', reason: 'already_done', at: 900 },
    };
    expect(KioskViewSchema.safeParse({ screen: 'staff_approve', approval }).success).toBe(true);
    expect(KioskApprovalSchema.safeParse({ grant, expiresAt: 1000, needsPin: true }).success).toBe(
      true,
    );
    const hard = { ...approval, guest: { ...approval.guest, reason: 'revoked' } };
    expect(KioskApprovalSchema.safeParse(hard).success).toBe(false);
    const extra = { ...approval, guest: { ...approval.guest, email: 'a@b.c' } };
    expect(KioskApprovalSchema.safeParse(extra).success).toBe(false);
    expect(KioskViewSchema.safeParse({ screen: 'see_desk', staffNote: 'locked' }).success).toBe(
      true,
    );
    expect(KioskViewSchema.safeParse({ screen: 'see_desk', staffNote: 'role' }).success).toBe(
      false,
    );
  });
  it('allows both routes on a kiosk, refused while paused', () => {
    for (const path of ['/scan/kiosk/approve', '/scan/kiosk/approve/pin']) {
      const e = KIOSK_ALLOWED_ENDPOINTS.find((x) => x.method === 'POST' && x.path === path);
      expect(e?.paused).toBe('refuse');
      expect(e?.response).toBe(KioskViewSchema);
    }
  });
});
