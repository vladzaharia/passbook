import { describe, expect, it } from 'vitest';
import {
  type AssuranceFactor,
  type AssuranceLevel,
  DEFAULT_MINIMUMS,
  effectiveMinimum,
  levelOf,
  meets,
  needsStepUp,
  StaffAssuranceSchema,
} from './assurance.ts';

type Row = {
  name: string;
  factor: AssuranceFactor;
  badges: boolean;
  personalPin?: boolean;
  staffPin?: boolean;
  passkey?: boolean;
  level: AssuranceLevel;
};

/** The owner's ladder, row by row. */
const LADDER: Row[] = [
  { name: 'Polaris ID passkey', factor: 'polaris', badges: true, passkey: true, level: 'top' },
  { name: 'static + PIN', factor: 'static', badges: true, personalPin: true, level: 'high' },
  { name: 'printed + PIN', factor: 'printed', badges: true, personalPin: true, level: 'high' },
  { name: 'rolling + PIN', factor: 'rolling', badges: true, personalPin: true, level: 'high' },
  {
    name: 'Secure NFC + PIN',
    factor: 'secure-nfc',
    badges: true,
    personalPin: true,
    level: 'high',
  },
  { name: 'Basic NFC + PIN', factor: 'basic-nfc', badges: true, personalPin: true, level: 'high' },
  { name: 'staff PIN, badges off', factor: 'staff-pin', badges: false, level: 'high' },
  { name: 'rolling', factor: 'rolling', badges: true, level: 'medium' },
  { name: 'Secure NFC', factor: 'secure-nfc', badges: true, level: 'medium' },
  { name: 'staff PIN, badges on', factor: 'staff-pin', badges: true, level: 'medium' },
  { name: 'static', factor: 'static', badges: true, level: 'low' },
  { name: 'printed', factor: 'printed', badges: true, level: 'low' },
  { name: 'Basic NFC', factor: 'basic-nfc', badges: true, level: 'low' },
];

describe('levelOf', () => {
  for (const r of LADDER) {
    it(`${r.name} is ${r.level}`, () => {
      expect(
        levelOf({
          factor: r.factor,
          badgesEnabled: r.badges,
          personalPin: r.personalPin,
          staffPin: r.staffPin,
          passkey: r.passkey,
        }),
      ).toBe(r.level);
    });
  }

  it('Polaris ID needs the passkey claim for top', () => {
    expect(levelOf({ factor: 'polaris', badgesEnabled: true, passkey: false })).toBe('high');
    expect(levelOf({ factor: 'polaris', badgesEnabled: true })).toBe('high');
  });

  it('a badge then the staff PIN is the max of the two', () => {
    const f = (factor: AssuranceFactor, badgesEnabled: boolean) =>
      levelOf({ factor, staffPin: true, badgesEnabled });
    expect(f('static', true)).toBe('medium');
    expect(f('basic-nfc', true)).toBe('medium');
    expect(f('rolling', true)).toBe('medium');
    expect(f('secure-nfc', true)).toBe('medium');
    expect(f('static', false)).toBe('high');
    expect(f('rolling', false)).toBe('high');
  });

  it('never reaches high with the staff PIN while badges are on', () => {
    for (const factor of ['static', 'printed', 'rolling', 'basic-nfc', 'secure-nfc'] as const) {
      expect(levelOf({ factor, staffPin: true, badgesEnabled: true })).not.toBe('high');
    }
  });

  it('a personal PIN is ignored on a staff PIN or Polaris ID', () => {
    expect(levelOf({ factor: 'staff-pin', personalPin: true, badgesEnabled: true })).toBe('medium');
  });
});

describe('meets and defaults', () => {
  it('orders low < medium < high < top', () => {
    expect(meets('top', 'high')).toBe(true);
    expect(meets('high', 'high')).toBe(true);
    expect(meets('medium', 'high')).toBe(false);
    expect(meets('low', 'medium')).toBe(false);
  });

  it('sign-in and approval default to medium, so a static badge cannot', () => {
    expect(DEFAULT_MINIMUMS.signIn).toBe('medium');
    expect(DEFAULT_MINIMUMS.approve).toBe('medium');
    expect(DEFAULT_MINIMUMS.networkedApprove).toBe('medium');
    expect(DEFAULT_MINIMUMS.access).toBe('low');
    expect(meets('low', DEFAULT_MINIMUMS.signIn)).toBe(false);
    expect(meets('medium', DEFAULT_MINIMUMS.approve)).toBe(true);
  });

  it('a session may raise the minimum, never lower it', () => {
    expect(effectiveMinimum('medium', 'high')).toBe('high');
    expect(effectiveMinimum('high', 'low')).toBe('high');
    expect(effectiveMinimum('medium')).toBe('medium');
  });

  it('the badge switch needs a step-up both ways; levels only when lowered', () => {
    expect(needsStepUp('scan.badges.enabled', 'low', 'low')).toBe(true);
    expect(needsStepUp('scan.levels.approve', 'medium', 'low')).toBe(true);
    expect(needsStepUp('scan.levels.approve', 'medium', 'high')).toBe(false);
    expect(needsStepUp('scan.overrideFactor', 'low', 'low')).toBe(false);
  });
});

describe('session shape', () => {
  it('refuses a client-chosen field', () => {
    const ok = { level: 'medium', via: { factor: 'rolling', pin: false } };
    expect(StaffAssuranceSchema.safeParse(ok).success).toBe(true);
    expect(StaffAssuranceSchema.safeParse({ ...ok, level: 'root' }).success).toBe(false);
  });
});
