import { describe, expect, it } from 'vitest';
import {
  KitPrintRequestSchema,
  PracticeProgressSchema,
  PracticeProgressUpdateSchema,
  TrainingSetupSchema,
} from '../contracts/scan-practice.ts';
import { SETUP_SIGNALS } from './module-types.ts';
import { PRESET_BY_ID } from './presets.ts';

const SPEC_ROWS: Record<string, string> = {
  'No phone': 'no_phone',
  'Email, no code': 'email_no_code',
  "Won't scan": 'wont_scan',
  'Back again': 'back_again',
  'Too early': 'too_early',
  'Wrong day': 'wrong_day',
  Group: 'group',
  'Photo not them': 'photo_not_them',
  Screenshot: 'screenshot',
  Offline: 'offline',
  'Printed ticket': 'printed_ticket',
  Full: 'full',
  'Needs a Greenlight': 'needs_manager',
  Guest: 'guest',
  Tag: 'tag',
  Balance: 'balance',
  Pickup: 'pickup',
  'ID first': 'id_first',
  'Old code': 'old_code',
};

/** Spec 7.1: the six pocket card rows of each preset. */
const SPEC_POCKET: Record<string, string> = {
  gym: "No phone, Email no code, Won't scan, Back again, Photo not them, Needs a Greenlight",
  events: 'Screenshot, Wrong day, Back again, Group, Email no code, Offline',
  festivals: "Wrong day, Offline, Back again, Group, Screenshot, Won't scan",
  clubs: 'ID first, Full, Screenshot, Back again, Needs a Greenlight, Offline',
  conferences: 'Wrong day, No phone, Printed ticket, Full, Photo not them, Email no code',
  attractions: 'Too early, Group, Full, Printed ticket, Back again, Email no code',
  building: 'Photo not them, Tag, Guest, Too early, Needs a Greenlight, No phone',
  campus: 'Photo not them, Tag, Guest, Too early, Back again, No phone',
  coworking: 'Guest, Too early, Photo not them, Tag, No phone, Email no code',
  counter: "Balance, Pickup, Photo not them, No phone, Won't scan, Email no code",
  custom: "No phone, Email no code, Won't scan, Back again, Offline, Needs a Greenlight",
};

/** Spec 7.1: the modules of the presets that name them. */
const SPEC_MODULES: Record<string, string[]> = {
  gym: ['ins_outs', 'wrong_door', 'photo_name', 'visitors', 'approval'],
  events: ['ins_outs', 'wrong_door', 'groups', 'screenshots', 'printed', 'capacity'],
  festivals: ['ins_outs', 'wrong_door', 'groups', 'screenshots', 'printed', 'offline'],
  clubs: ['capacity', 'ins_outs', 'screenshots', 'approval', 'house_rules'],
  attractions: ['wrong_door', 'groups', 'capacity', 'printed', 'ins_outs'],
  campus: ['photo_name', 'tags', 'visitors', 'wrong_door', 'ins_outs'],
  custom: [],
};

describe('presets against the spec', () => {
  it('has the pocket rows of 7.1', () => {
    for (const [id, text] of Object.entries(SPEC_POCKET)) {
      const want = text
        .split(', ')
        .map((n) => SPEC_ROWS[n.replace('Email no code', 'Email, no code')]);
      const rows = PRESET_BY_ID[id as keyof typeof PRESET_BY_ID].pocketRows;
      expect([...rows].sort(), id).toEqual([...want].sort());
    }
  });

  it('has the modules of 7.1', () => {
    for (const [id, want] of Object.entries(SPEC_MODULES)) {
      const got = PRESET_BY_ID[id as keyof typeof PRESET_BY_ID].modules;
      expect([...got].sort(), id).toEqual([...want].sort());
    }
  });
});

const setup = {
  roles: ['scanner'],
  preset: 'gym',
  modulesOn: [],
  modulesOff: [],
  houseRules: [],
  contacts: [],
  replacedRows: {},
  requirePractice: 'offer',
};

describe('contracts', () => {
  const kit = {
    pieces: ['pocket_cards'],
    stations: {},
    cards: { scanner: 2 },
    setup,
    paper: 'letter',
    cardStock: 'badge_insert',
    cover: 'panel',
    size: 'standard',
    motif: 'none',
  };

  it('parses a kit print request with one role', () => {
    expect(KitPrintRequestSchema.safeParse(kit).success).toBe(true);
    expect(KitPrintRequestSchema.safeParse({ ...kit, cards: {} }).success).toBe(true);
    expect(KitPrintRequestSchema.safeParse({ ...kit, cards: { scanner: 9 } }).success).toBe(false);
  });

  it('rejects no roles, repeated roles and a module both on and off', () => {
    const bad = (o: object) =>
      KitPrintRequestSchema.safeParse({ ...kit, setup: { ...setup, ...o } }).success;
    expect(bad({ roles: [] })).toBe(false);
    expect(bad({ roles: ['desk', 'desk'] })).toBe(false);
    expect(bad({ modulesOn: ['groups'], modulesOff: ['groups'] })).toBe(false);
    expect(bad({ modulesOn: ['groups'], modulesOff: ['tags'] })).toBe(true);
  });

  it('scopes replaced rows by role', () => {
    const ok = (replacedRows: object) =>
      TrainingSetupSchema.safeParse({ ...setup, replacedRows }).success;
    expect(ok({ scanner: ['guest'], desk: ['undo', 'family'] })).toBe(true);
    expect(ok({ desk: ['guest'] })).toBe(false);
    expect(ok({ manager: ['far_away', 'asked_pin', 'too_late'] })).toBe(false);
  });

  it('parses each progress event kind, and reads values it does not know', () => {
    const ev = (e: object) => PracticeProgressUpdateSchema.safeParse(e).success;
    expect(ev({ kind: 'step_done', round: 'scanner', step: 'scanner.green' })).toBe(true);
    expect(
      ev({ kind: 'call_answered', round: 'scanner', step: 'scanner.your_call', answer: 'let_in' }),
    ).toBe(true);
    expect(ev({ kind: 'chapter_start', round: 'scanner', chapter: 'offline' })).toBe(true);
    expect(ev({ kind: 'chapter_reset', round: 'scanner', chapter: 'tags' })).toBe(true);
    expect(ev({ kind: 'run_start', round: 'scanner', run: 'rusty' })).toBe(true);
    expect(ev({ kind: 'round_complete', round: 'desk' })).toBe(true);
    expect(ev({ round: 'scanner', step: 'scanner.green' })).toBe(false);
    const progress = {
      staffId: '0190a5c2-7d6e-7000-8000-000000000001',
      round: 'scanner',
      state: 'in_progress',
      run: 'chapter',
      currentStep: 'scanner.m_future',
      chapter: 'future_chapter',
      stepsDone: ['scanner.green', 'scanner.m_future'],
      kitEdition: 'e1',
      practisedAt: null,
      updatedAt: 1,
    };
    expect(PracticeProgressSchema.safeParse(progress).success).toBe(true);
  });
});

describe('SK26 contract additions', () => {
  it('accepts the two new modules in a stored setup', () => {
    const r = TrainingSetupSchema.safeParse({
      roles: ['scanner'],
      modulesOn: ['livecode', 'marquee'],
      modulesOff: [],
    });
    expect(r.success || r.error.issues.map((i) => i.path.join('.'))).not.toContain('modulesOn.0');
  });

  it('carries the eight org signals', () => {
    for (const s of [
      'livecode_in_use',
      'marquee_paired',
      'lobby_paired',
      'operator_paired',
      'managers_set',
      'tags_linked',
      'guest_codes',
      'prints_issued',
    ]) {
      expect(SETUP_SIGNALS).toContain(s);
    }
  });
});
