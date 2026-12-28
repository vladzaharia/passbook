import { describe, expect, it } from 'vitest';
import { NfcStatusSchema, VasKeySchema } from './nfc.ts';
import {
  SCAN_HEADS_UP_REASONS,
  ScanActionInputSchema,
  ScanAdminScopeSchema,
  ScanCardSchema,
  ScannerSettingsSchema,
  ScannerSettingsWriteSchema,
  ScanOccupancySchema,
  ScanOutcomeSchema,
  ScanReasonSchema,
  ScanUndoRequestSchema,
  TimeZoneSchema,
  UuidV7Schema,
} from './scan.ts';
import { ScanActRequestSchema } from './scan-act.ts';
import { ScanDisplaySchema } from './scan-display.ts';
import { ScanPairResponseSchema, ScanSessionSchema } from './scan-session.ts';
import {
  CreateScanEventSchema,
  CreateScannerSchema,
  ScanEventSchema,
  ScanFeedRowSchema,
  ScannerSchema,
  ScanRecordSchema,
  UpdateScanEventSchema,
} from './scanners.ts';

const id = '01900000-0000-7000-8000-000000000001';
const key = '01900000-0000-7000-8000-0000000000aa';
const counts = { today: 3, event: null, asOf: 1, configRev: 2 };
const settings = {
  flow: 'auto',
  defaultActionId: null,
  roleWithoutSignIn: 'door',
  staffSignIn: false,
  letInAgain: 'manager',
  reader: 'none',
  lookup: true,
  offline: false,
  dailyAmount: null,
} as const;

const outcome = {
  scanId: id,
  kind: 'refused',
  reason: 'not_found',
  replay: false,
  action: null,
  card: null,
  previous: null,
  template: null,
  at: 5,
  cooldownRemainingMs: null,
  value: null,
  flags: [],
  overridable: false,
  approvals: false,
  group: null,
  counts,
  milestone: null,
  undoUntil: null,
  access: null,
  display: null,
};

describe('scan contracts', () => {
  it('round trips an outcome, with and without a milestone', () => {
    expect(ScanOutcomeSchema.parse(outcome)).toEqual(outcome);
    expect(ScanOutcomeSchema.parse({ ...outcome, milestone: 'reward' }).milestone).toBe('reward');
    expect(ScanOutcomeSchema.safeParse({ ...outcome, milestone: 'party' }).success).toBe(false);
  });

  it('never accepts receipt prompts on replays or refusals', () => {
    const arrival = {
      ...outcome,
      kind: 'ok',
      reason: null,
      action: { id: 'check_in', label: 'Check in', kind: 'check_in' },
      receiptOffer: true,
      receiptLocator: 'a'.repeat(32),
    };
    expect(ScanOutcomeSchema.safeParse(arrival).success).toBe(true);
    for (const conflict of [
      { receiptOffer: undefined },
      { receiptLocator: undefined },
      { receiptLocator: 'invalid' },
    ])
      expect(ScanOutcomeSchema.safeParse({ ...arrival, ...conflict }).success).toBe(false);
    expect(ScanOutcomeSchema.safeParse({ ...arrival, replay: true }).success).toBe(false);
    expect(ScanOutcomeSchema.safeParse({ ...outcome, receiptOffer: true }).success).toBe(false);
    expect(ScanOutcomeSchema.safeParse({ ...arrival, receiptOffer: false }).success).toBe(false);
  });

  it('round trips a session', () => {
    const session = {
      principal: 'scanner',
      state: 'ready',
      scanner: {
        id,
        name: 'Front door',
        kind: 'device',
        deviceRole: 'scan',
        mode: 'live',
        orgId: id,
        orgName: 'Northwind',
        timeZone: 'Europe/Berlin',
        settings,
      },
      admin: null,
      event: {
        id,
        name: 'Gala',
        opensAt: 1,
        closesAt: 2,
        timeZone: 'UTC',
        reentry: false,
        note: 'Check ID.',
      },
      templates: [],
      formats: ['qr'],
      staff: null,
      staffList: null,
      approvals: false,
      csrfToken: 'x',
      undoWindowMinutes: 10,
      counts,
    };
    expect(ScanSessionSchema.parse(session)).toEqual(session);
    expect(ScanSessionSchema.parse({ ...session, resultFrame: false }).resultFrame).toBe(false);
    expect(
      ScanPairResponseSchema.parse({ ...session, proposedType: 'operator' }).proposedType,
    ).toBe('operator');
    expect(ScanPairResponseSchema.safeParse({ ...session, proposedType: 'monitor' }).success).toBe(
      false,
    );
    expect(ScanSessionSchema.safeParse({ ...session, resultFrame: 'on' }).success).toBe(false);
    expect(
      ScanSessionSchema.safeParse({
        ...session,
        event: { ...session.event, note: 'x'.repeat(141) },
      }).success,
    ).toBe(false);
  });

  it('round trips the console shapes', () => {
    const scanner = {
      id,
      orgId: id,
      mode: 'live',
      kind: 'device',
      deviceRole: 'scan',
      name: 'Door',
      accepts: { eventId: id },
      settings,
      timeZone: 'UTC',
      status: 'paired',
      online: true,
      pairedAt: 1,
      pairedLabel: 'iPhone',
      lastSeenAt: 2,
      expiresAt: null,
      staff: null,
      today: 4,
      createdAt: 1,
    };
    expect(ScannerSchema.parse(scanner)).toEqual(scanner);
    const display = { ...scanner, kind: 'display', deviceRole: 'customer', accepts: null };
    expect(ScannerSchema.parse(display)).toEqual(display);
    expect(ScannerSchema.safeParse({ ...scanner, kind: 'kiosk' }).success).toBe(false);
    const event = {
      id,
      orgId: id,
      mode: 'live',
      name: 'Gala',
      templateIds: [id],
      match: null,
      opensAt: 1,
      closesAt: 2,
      timeZone: 'UTC',
      capacity: 500,
      reentry: false,
      note: 'Info',
      status: 'live',
      arrived: 1,
      expected: 2,
      scanners: 1,
    };
    expect(ScanEventSchema.parse(event)).toEqual(event);
    const vas = {
      id,
      identityId: id,
      orgId: id,
      keyId: 'abcdef01',
      state: 'active',
      createdAt: 1,
      activatedAt: 1,
      retiredAt: null,
      passCount: 0,
      passesLeft: null,
    };
    expect(VasKeySchema.parse(vas)).toEqual(vas);
    expect(
      NfcStatusSchema.parse({
        enabled: false,
        identities: [{ id, label: 'Platform', nfcEnabled: false, keys: [vas] }],
      }).enabled,
    ).toBe(false);
  });

  it('keeps an event note to 140 characters and a window forward', () => {
    const create = {
      orgId: id,
      name: 'Gala',
      templateIds: [id],
      opensAt: 1,
      closesAt: 2,
      timeZone: 'UTC',
    };
    expect(CreateScanEventSchema.safeParse({ ...create, note: 'x'.repeat(140) }).success).toBe(
      true,
    );
    expect(CreateScanEventSchema.safeParse({ ...create, note: 'x'.repeat(141) }).success).toBe(
      false,
    );
    expect(CreateScanEventSchema.safeParse({ ...create, closesAt: 1 }).success).toBe(false);
  });

  it('accepts stored event accepted codes (a set or null) and refuses an empty or unknown set', () => {
    const create = {
      orgId: id,
      name: 'Gala',
      templateIds: [id],
      opensAt: 1,
      closesAt: 2,
      timeZone: 'UTC',
    };
    for (const acceptedCodes of [['live'], null]) {
      expect(CreateScanEventSchema.safeParse({ ...create, acceptedCodes }).success).toBe(true);
      expect(UpdateScanEventSchema.safeParse({ acceptedCodes }).success).toBe(true);
    }
    for (const acceptedCodes of [[], ['static']]) {
      expect(CreateScanEventSchema.safeParse({ ...create, acceptedCodes }).success).toBe(false);
      expect(UpdateScanEventSchema.safeParse({ acceptedCodes }).success).toBe(false);
    }
    expect(CreateScanEventSchema.safeParse(create).success).toBe(true);
    expect(UpdateScanEventSchema.safeParse({ name: 'Gala' }).success).toBe(true);
  });

  it('refuses the retired tag level and minimum on a settings write, naming acceptedCodes', () => {
    for (const key of ['level', 'min']) {
      const res = ScannerSettingsWriteSchema.partial().safeParse({ tags: { [key]: 'secure' } });
      expect(res.success).toBe(false);
      expect(JSON.stringify(res.error?.issues)).toContain('acceptedCodes');
    }
    expect(
      ScannerSettingsWriteSchema.partial().safeParse({ tags: { assign: 'desk' } }).success,
    ).toBe(true);
  });

  it('validates a scanner create body', () => {
    const body = {
      orgId: id,
      name: 'Door',
      kind: 'terminal',
      accepts: { templateIds: [id] },
      timeZone: 'UTC',
    };
    expect(CreateScannerSchema.safeParse(body).success).toBe(true);
    expect(CreateScannerSchema.safeParse({ ...body, accepts: { templateIds: [] } }).success).toBe(
      false,
    );
  });
});

describe('scan records', () => {
  const record = {
    id,
    at: 1,
    outcome: 'ok',
    reason: null,
    kind: 'undo',
    actionId: null,
    actionLabel: 'Undo',
    direction: null,
    passId: id,
    passTitle: 'Anna',
    templateId: id,
    templateName: 'Ticket',
    eventId: null,
    eventName: null,
    scannerId: id,
    scannerName: 'Door',
    staffId: null,
    staffName: null,
    apiKeyId: null,
    approvedBy: null,
    method: 'manual',
    amount: null,
    before: null,
    claimedStaffName: null,
    after: null,
    passVersion: 2,
    override: false,
    offline: false,
    unverified: false,
    late: false,
    actor: { type: 'scanner', id },
    passState: null,
    undoneAt: null,
    undoneBy: null,
    undoes: key,
  };

  it('holds an undo row, and no ready outcome', () => {
    expect(ScanRecordSchema.parse(record)).toEqual(record);
    expect(ScanRecordSchema.safeParse({ ...record, outcome: 'ready' }).success).toBe(false);
    const feed = {
      id,
      at: 1,
      passId: id,
      externalId: null,
      templateId: id,
      eventId: null,
      actionId: null,
      kind: 'undo',
      outcome: 'heads_up',
      reason: 'already_done',
      amount: null,
      before: null,
      after: null,
      method: 'camera',
      scannerId: id,
      scannerName: 'Door',
      undoneAt: null,
    };
    expect(ScanFeedRowSchema.parse(feed)).toEqual(feed);
  });

  it('describes what a set accepts, and nothing it was not given', () => {
    const input = { type: 'integer', label: 'Seats', min: 0, max: 9, step: 1 };
    expect(ScanActionInputSchema.parse(input)).toEqual(input);
    expect(
      ScanActionInputSchema.parse({ type: 'string', label: 'Tier', enum: ['Silver', 'Gold'] }).enum,
    ).toEqual(['Silver', 'Gold']);
    expect(ScanActionInputSchema.safeParse({ type: 'object', label: 'x' }).success).toBe(false);
    expect(ScanActionInputSchema.safeParse({ type: 'string' }).success).toBe(false);
  });

  it('lets an admin put a scope on an undo, and no one add other keys', () => {
    const undo = { idempotencyKey: key };
    expect(ScanUndoRequestSchema.safeParse(undo).success).toBe(true);
    expect(
      ScanUndoRequestSchema.safeParse({ ...undo, scope: { orgId: id, timeZone: 'UTC' } }).success,
    ).toBe(true);
    expect(ScanUndoRequestSchema.safeParse({ ...undo, extra: 1 }).success).toBe(false);
  });

  it('carries the access block, null by default', () => {
    const access = {
      plan: { id: 'gold', label: '24/7 Gold', kind: 'always' },
      zone: { id, name: 'Pool' },
      closesAt: null,
      nextOpenAt: null,
      visits: { used: 1, limit: null },
      visit: true,
      timeZone: 'America/Los_Angeles',
    };
    expect(ScanOutcomeSchema.parse({ ...outcome, access }).access).toEqual(access);
    const { timeZone: _tz, ...noZone } = access;
    expect(ScanOutcomeSchema.safeParse({ ...outcome, access: noZone }).success).toBe(false);
    const cardAccess = ScanCardSchema.shape.access;
    expect(cardAccess.parse(access)).toEqual(access);
    expect(cardAccess.safeParse(noZone).success).toBe(false);
    expect(cardAccess.parse(undefined)).toBeNull();
    const { access: _drop, ...without } = outcome;
    expect(ScanOutcomeSchema.parse(without).access).toBeNull();
    expect(ScanOutcomeSchema.safeParse({ ...outcome, reason: 'outside_hours' }).success).toBe(true);
  });

  it('keeps a big columns row to 8 characters a value', () => {
    const row = (size: string, value: string) =>
      ScanDisplaySchema.safeParse({
        v: 1,
        screen: 'ok',
        templateVersion: 'v1',
        variant: null,
        identity: { holder: 'A', initials: 'A', photo: null },
        header: { icon: null, title: null, titleLines: 1, meta: null, chips: [] },
        panels: [
          {
            id: 'p',
            kind: 'ticket',
            title: 'T',
            icon: null,
            tone: null,
            rows: [
              {
                type: 'columns',
                id: 'r',
                size,
                oneLine: true,
                items: [
                  { label: 'Row', value },
                  { label: 'Seat', value: '12' },
                ],
              },
            ],
          },
        ],
        notes: { staff: null, refused: null },
      });
    expect(row('big', '12345678').error?.issues).toBeUndefined();
    expect(row('big', '123456789').success).toBe(false);
    expect(row('normal', '1234567890123456').success).toBe(true);
  });
});

describe('requests', () => {
  const act = {
    idempotencyKey: key,
    input: { code: 'abc', method: 'camera' },
    clientTs: 1,
    actionId: 'auto',
  };
  it('accepts a minimal act', () => {
    expect(ScanActRequestSchema.safeParse(act).success).toBe(true);
    expect(
      ScanActRequestSchema.safeParse({ ...act, input: { passId: id, method: 'manual' } }).success,
    ).toBe(true);
  });
  it('rejects an unknown key', () => {
    expect(ScanActRequestSchema.safeParse({ ...act, extra: 1 }).success).toBe(false);
  });
  it('rejects a non UUIDv7 key', () => {
    expect(UuidV7Schema.safeParse('11111111-1111-4111-8111-111111111111').success).toBe(false);
    expect(UuidV7Schema.safeParse(key).success).toBe(true);
  });
  it('checks time zones with Intl', () => {
    expect(TimeZoneSchema.safeParse('Europe/Berlin').success).toBe(true);
    expect(TimeZoneSchema.safeParse('Mars/Olympus').success).toBe(false);
    expect(ScanAdminScopeSchema.safeParse({ orgId: id, timeZone: 'nope' }).success).toBe(false);
  });
});

describe('occupancy reasons', () => {
  it('lists still_inside and not_inside as heads-up reasons the schema accepts', () => {
    for (const r of ['still_inside', 'not_inside'] as const) {
      expect(SCAN_HEADS_UP_REASONS).toContain(r);
      expect(ScanReasonSchema.safeParse(r).success).toBe(true);
    }
  });
});

describe('occupancy fields on an outcome', () => {
  const occupancy = {
    place: { kind: 'zone', id, name: 'Pool' },
    direction: 'in',
    auto: false,
    state: 'in',
    since: 5,
    via: 'Pool gate',
    stayMs: null,
    inNow: 12,
    capacity: 25,
    turnaround: null,
  } as const;
  const place = { name: 'Pool', inNow: 12, capacity: 25 };

  it("keeps today's outcome byte for byte and accepts null", () => {
    const old = ScanOutcomeSchema.parse(outcome);
    expect('occupancy' in old).toBe(false);
    expect(ScanOutcomeSchema.parse({ ...outcome, occupancy: null }).occupancy).toBeNull();
  });
  it('accepts an occupancy and a place count, and rejects a bad one', () => {
    const parsed = ScanOutcomeSchema.parse({
      ...outcome,
      occupancy,
      counts: { ...counts, place },
    });
    expect(parsed.occupancy).toEqual(occupancy);
    expect(parsed.counts.place).toEqual(place);
    expect(ScanOccupancySchema.safeParse({ ...occupancy, state: 'away' }).success).toBe(false);
    expect(
      ScanOccupancySchema.safeParse({ ...occupancy, place: { kind: 'door', id, name: 'x' } })
        .success,
    ).toBe(false);
    expect(
      ScanOutcomeSchema.safeParse({ ...outcome, counts: { ...counts, place: { name: 'x' } } })
        .success,
    ).toBe(false);
  });
});

describe('ScannerSettings appearance and monitorAudience', () => {
  it('parses with and without the fields', () => {
    expect(ScannerSettingsSchema.parse(settings)).toEqual(settings);
    const set = ScannerSettingsSchema.parse({
      ...settings,
      appearance: 'dark',
      monitorAudience: 'staff',
    });
    expect(set).toMatchObject({ appearance: 'dark', monitorAudience: 'staff' });
  });
  it('rejects a value outside the lists', () => {
    expect(ScannerSettingsSchema.safeParse({ ...settings, appearance: 'sepia' }).success).toBe(
      false,
    );
    expect(ScannerSettingsSchema.safeParse({ ...settings, monitorAudience: 'all' }).success).toBe(
      false,
    );
  });
});
