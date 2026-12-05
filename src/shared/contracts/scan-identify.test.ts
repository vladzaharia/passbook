import { describe, expect, it } from 'vitest';
import { SCAN_IDENTIFY_COPY } from '../copy/scan-identify.ts';
import { cameraOf, identifyOf, resultFrameOf } from '../scan-defaults.ts';
import { ScannerSettingsSchema, ScannerSettingsWriteSchema } from './scan.ts';
import { ScanActRequestSchema } from './scan-act.ts';
import { ScanBatchItemSchema } from './scan-batch-item.ts';
import { ScanHelpRaiseSchema } from './scan-help.ts';
import { ScanHelpNoteDoorbellSchema } from './scan-help-events.ts';
import {
  HELP_NOTE_CAP,
  ScanHelpNoteRequestSchema,
  ScanHelpNoteSchema,
  ScanHelpNotesSchema,
} from './scan-help-notes.ts';
import { NOTE_ERROR_CODES, NOTE_MAX, PassNoteSyncItemSchema } from './scan-history.ts';
import {
  IDENTIFY_ERROR_CODES,
  IDENTIFY_PASS_CAP,
  IdentifyResultSchema,
  ScanActivityFeedSchema,
  ScanIdentifyFeedSchema,
  ScanIdentifyRequestSchema,
} from './scan-identify.ts';
import { CreateScanStaffSchema, ScanListQuerySchema, UpdateScanStaffSchema } from './scanners.ts';
import { ScanDeviceOverridesWriteSchema } from './scanning-device-overrides-write.ts';
import { ScanDeviceOverridesSchema } from './scanning-sessions.ts';
import { OrgSettingsSchema } from './settings.ts';

const ID = '0190a1b2-c3d4-7e5f-8a9b-0c1d2e3f4a5b';
const ORG = '0190a1b2-c3d4-7e5f-8a9b-0c1d2e3f4a5c';
/** Scanner settings JSON as stored before Identify and the camera setting existed. */
const OLD_SETTINGS = {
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
const READ = { idempotencyKey: ID, input: { code: 'ABC', method: 'camera' }, clientTs: 1 };

describe('scanner settings: identify and camera', () => {
  it('reads old JSON as identify off and camera on', () => {
    const parsed = ScannerSettingsSchema.parse(OLD_SETTINGS);
    expect(parsed.identify).toBeUndefined();
    expect(identifyOf(parsed)).toBe('off');
    expect(cameraOf(parsed)).toBe('on');
    expect(identifyOf(null)).toBe('off');
    expect(cameraOf(undefined)).toBe('on');
  });

  it('keeps the stored values', () => {
    const parsed = ScannerSettingsSchema.parse({
      ...OLD_SETTINGS,
      identify: 'default',
      camera: 'off',
    });
    expect(identifyOf(parsed)).toBe('default');
    expect(cameraOf(parsed)).toBe('off');
  });

  it('refuses unknown values', () => {
    expect(ScannerSettingsSchema.safeParse({ ...OLD_SETTINGS, identify: 'on' }).success).toBe(
      false,
    );
    expect(ScannerSettingsSchema.safeParse({ ...OLD_SETTINGS, camera: true }).success).toBe(false);
  });

  it('a partial write adds neither key', () => {
    expect(ScannerSettingsWriteSchema.partial().parse({ lookup: true })).toEqual({ lookup: true });
  });

  it('device overrides take both keys, absent follows the session', () => {
    for (const schema of [ScanDeviceOverridesSchema, ScanDeviceOverridesWriteSchema]) {
      expect(schema.parse({})).toEqual({});
      expect(schema.parse({ identify: 'allowed', camera: 'off' })).toEqual({
        identify: 'allowed',
        camera: 'off',
      });
      expect(schema.safeParse({ camera: 'auto' }).success).toBe(false);
    }
  });
});

describe('result frame', () => {
  it('org setting defaults on; old JSON parses to on', () => {
    expect(OrgSettingsSchema.parse({})['scan.resultFrame']).toBe(true);
    expect(OrgSettingsSchema.parse({ 'scan.resultFrame': false })['scan.resultFrame']).toBe(false);
    expect(OrgSettingsSchema.safeParse({ 'scan.resultFrame': 'on' }).success).toBe(false);
  });

  it('a scanner may override it; null or absent follows the org', () => {
    const old = ScannerSettingsSchema.parse(OLD_SETTINGS);
    expect(old.resultFrame).toBeUndefined();
    expect(resultFrameOf(old, false)).toBe(false);
    expect(resultFrameOf(old, undefined)).toBe(true);
    const off = ScannerSettingsSchema.parse({ ...OLD_SETTINGS, resultFrame: false });
    expect(resultFrameOf(off, true)).toBe(false);
    const follow = ScannerSettingsSchema.parse({ ...OLD_SETTINGS, resultFrame: null });
    expect(resultFrameOf(follow, false)).toBe(false);
    expect(ScannerSettingsSchema.safeParse({ ...OLD_SETTINGS, resultFrame: 'on' }).success).toBe(
      false,
    );
    expect(ScannerSettingsWriteSchema.partial().parse({ lookup: true })).toEqual({ lookup: true });
  });
});

describe('staff identify and cameraDefault', () => {
  it('accepts on, off and null (follow the device)', () => {
    for (const cameraDefault of ['on', 'off', null]) {
      expect(UpdateScanStaffSchema.parse({ cameraDefault }).cameraDefault).toBe(cameraDefault);
    }
    expect(UpdateScanStaffSchema.safeParse({ cameraDefault: 'auto' }).success).toBe(false);
    const created = CreateScanStaffSchema.parse({ orgId: ORG, name: 'Ana', role: 'door' });
    expect(created.identify).toBeUndefined();
    expect(created.cameraDefault).toBeUndefined();
  });
});

describe('identify request and result', () => {
  it('extends the resolve request with via, strictly', () => {
    expect(ScanIdentifyRequestSchema.safeParse({ ...READ, via: 'scan' }).success).toBe(true);
    expect(ScanIdentifyRequestSchema.safeParse(READ).success).toBe(false);
    expect(ScanIdentifyRequestSchema.safeParse({ ...READ, via: 'kiosk' }).success).toBe(false);
    expect(ScanIdentifyRequestSchema.safeParse({ ...READ, via: 'scan', act: true }).success).toBe(
      false,
    );
  });

  it('carries no record on not_found or a rolling_static refusal', () => {
    expect(
      IdentifyResultSchema.parse({ id: ID, at: 1, outcome: 'not_found' }).record,
    ).toBeUndefined();
    expect(
      IdentifyResultSchema.safeParse({
        id: ID,
        at: 1,
        outcome: 'refused',
        reason: 'rolling_static',
      }).success,
    ).toBe(true);
  });

  it('carries a record only when identified', () => {
    const record = {
      holder: { title: 'Ana', subtitle: null, photoUrl: null, display: null },
      passes: [
        {
          passId: ID,
          title: 'Member',
          status: 'active',
          validity: { from: null, until: null },
          inNow: null,
          actions: [],
        },
      ],
      recent: [],
    };
    const base = { id: ID, at: 1, record };
    expect(IdentifyResultSchema.safeParse({ ...base, outcome: 'identified' }).success).toBe(true);
    expect(IdentifyResultSchema.safeParse({ ...base, outcome: 'not_found' }).success).toBe(false);
    expect(
      IdentifyResultSchema.safeParse({ ...base, outcome: 'refused', reason: 'rolling_static' })
        .success,
    ).toBe(false);
  });

  it('links a help request only from via help', () => {
    const req = { ...READ, helpRequestId: ID };
    expect(ScanIdentifyRequestSchema.safeParse({ ...req, via: 'help' }).success).toBe(true);
    expect(ScanIdentifyRequestSchema.safeParse({ ...req, via: 'scan' }).success).toBe(false);
    expect(ScanIdentifyRequestSchema.safeParse({ ...req, via: 'lookup' }).success).toBe(false);
  });

  it('API keys list identifies and both kinds, ids only', () => {
    const row = {
      id: ID,
      at: 1,
      kind: 'identify',
      outcome: 'identified',
      reason: null,
      via: 'scan',
      method: 'camera',
      passId: ID,
      templateId: null,
      scannerId: ID,
      scannerName: 'Door 1',
      usedScanId: null,
    };
    const page = { items: [row], nextCursor: null };
    expect(ScanIdentifyFeedSchema.parse(page).items[0]).not.toHaveProperty('staffName');
    expect(ScanActivityFeedSchema.safeParse(page).success).toBe(true);
  });

  it('caps the passes in a record', () => {
    const pass = {
      passId: ID,
      title: 'Member',
      status: 'active',
      validity: { from: null, until: null },
      inNow: null,
      actions: [{ id: 'check_in', label: 'Check in now', allowed: true }],
    };
    const result = (n: number) => ({
      id: ID,
      at: 1,
      outcome: 'identified',
      record: {
        holder: { title: 'Ana', subtitle: null, photoUrl: null, display: null },
        passes: Array.from({ length: n }, () => pass),
        recent: [],
      },
    });
    expect(IdentifyResultSchema.safeParse(result(IDENTIFY_PASS_CAP)).success).toBe(true);
    expect(IdentifyResultSchema.safeParse(result(IDENTIFY_PASS_CAP + 1)).success).toBe(false);
    expect(IdentifyResultSchema.safeParse(result(0)).success).toBe(false);
  });

  it('an act names its identify origin strictly', () => {
    const act = { ...READ, input: { passId: ID, method: 'manual' }, actionId: 'auto' };
    expect(ScanActRequestSchema.safeParse({ ...act, origin: { identifyId: ID } }).success).toBe(
      true,
    );
    expect(
      ScanActRequestSchema.safeParse({ ...act, origin: { identifyId: ID, passId: ID } }).success,
    ).toBe(false);
    const fromCode = { ...act, input: READ.input, origin: { identifyId: ID } };
    expect(ScanActRequestSchema.safeParse(fromCode).success).toBe(false);
    expect(ScanActRequestSchema.safeParse({ ...fromCode, origin: undefined }).success).toBe(true);
  });

  it('an offline item may only say it came from identify', () => {
    const item = { idempotencyKey: ID, code: 'ABC', method: 'camera', clientTs: 1 };
    expect(ScanBatchItemSchema.safeParse({ ...item, origin: 'identify' }).success).toBe(true);
    expect(ScanBatchItemSchema.safeParse({ ...item, origin: 'lookup' }).success).toBe(false);
  });

  it('lists scans only unless asked', () => {
    expect(ScanListQuerySchema.parse({ orgId: ORG }).kind).toBe('scan');
    expect(ScanListQuerySchema.parse({ orgId: ORG, kind: 'all' }).kind).toBe('all');
  });

  it('has copy for every identify, note and help note error', () => {
    for (const code of [
      ...IDENTIFY_ERROR_CODES,
      ...NOTE_ERROR_CODES,
      'HELP_NOTE_DEVICE',
      'HELP_CLOSED',
    ] as const) {
      expect(SCAN_IDENTIFY_COPY.errors[code]).toBeTruthy();
    }
  });
});

describe('notes', () => {
  it('queues a note for a pass or a code, never both', () => {
    const item = { body: 'Bring towel card', idempotencyKey: ID, clientTs: 1 };
    expect(PassNoteSyncItemSchema.safeParse({ ...item, target: { passId: ID } }).success).toBe(
      true,
    );
    expect(
      PassNoteSyncItemSchema.safeParse({ ...item, target: { code: 'ABC', method: 'camera' } })
        .success,
    ).toBe(true);
    expect(
      PassNoteSyncItemSchema.safeParse({
        ...item,
        target: { passId: ID, code: 'ABC', method: 'camera' },
      }).success,
    ).toBe(false);
    expect(PassNoteSyncItemSchema.safeParse({ ...item, target: { code: 'ABC' } }).success).toBe(
      false,
    );
  });

  it('org note suggestions default to none and cap at 8', () => {
    expect(OrgSettingsSchema.parse({})['scan.noteSuggestions']).toEqual([]);
    const many = Array.from({ length: 9 }, (_, i) => `Note ${i}`);
    expect(OrgSettingsSchema.safeParse({ 'scan.noteSuggestions': many }).success).toBe(false);
  });

  it('a raise may carry one note within the cap', () => {
    const raise = { idempotencyKey: ID, kind: 'help', topic: 'scanner_help' };
    expect(ScanHelpRaiseSchema.safeParse({ ...raise, note: 'Left her card' }).success).toBe(true);
    expect(
      ScanHelpRaiseSchema.safeParse({ ...raise, note: 'x'.repeat(NOTE_MAX + 1) }).success,
    ).toBe(false);
  });

  it('help notes: strict request, capped list, ids-only doorbell', () => {
    expect(
      ScanHelpNoteRequestSchema.safeParse({ body: 'On my way', idempotencyKey: ID }).success,
    ).toBe(true);
    expect(
      ScanHelpNoteRequestSchema.safeParse({ body: 'x', idempotencyKey: ID, side: 'responder' })
        .success,
    ).toBe(false);
    const note = ScanHelpNoteSchema.parse({
      id: ID,
      at: 1,
      body: 'On my way',
      by: 'Ana',
      side: 'responder',
      inFlight: true,
    });
    expect(ScanHelpNotesSchema.safeParse(Array(HELP_NOTE_CAP).fill(note)).success).toBe(true);
    expect(ScanHelpNotesSchema.safeParse(Array(HELP_NOTE_CAP + 1).fill(note)).success).toBe(false);
    const bell = ScanHelpNoteDoorbellSchema.parse({ help: { id: ID, noteId: ID, body: 'x' } });
    expect(bell.help).toEqual({ id: ID, noteId: ID });
  });
});
