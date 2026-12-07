import { describe, expect, it } from 'vitest';
import {
  type AssuranceFactor,
  type AssuranceLevel,
  DEFAULT_MINIMUMS,
  effectiveMinimum,
  levelOf,
  MINIMUM_SETTING,
  meets,
  needsStepUp,
  type PinKind,
  ScanCredentialSchema,
  StaffAssuranceSchema,
} from './assurance.ts';
import { OrgSettingsSchema } from './settings.ts';

type Cell = [AssuranceFactor, PinKind, boolean, AssuranceLevel];

/** The owner's ladder, cell by cell: factor, pin, badgesEnabled, level. 5 badges x 3 pins x 2 + 6. */
const CELLS: Cell[] = [
  ['static', 'none', true, 'low'],
  ['static', 'personal', true, 'high'],
  ['static', 'staff', true, 'medium'],
  ['static', 'none', false, 'low'],
  ['static', 'personal', false, 'low'],
  ['static', 'staff', false, 'low'],
  ['printed', 'none', true, 'low'],
  ['printed', 'personal', true, 'high'],
  ['printed', 'staff', true, 'medium'],
  ['printed', 'none', false, 'low'],
  ['printed', 'personal', false, 'low'],
  ['printed', 'staff', false, 'low'],
  ['basic-nfc', 'none', true, 'low'],
  ['basic-nfc', 'personal', true, 'high'],
  ['basic-nfc', 'staff', true, 'medium'],
  ['basic-nfc', 'none', false, 'low'],
  ['basic-nfc', 'personal', false, 'low'],
  ['basic-nfc', 'staff', false, 'low'],
  ['rolling', 'none', true, 'medium'],
  ['rolling', 'personal', true, 'high'],
  ['rolling', 'staff', true, 'medium'],
  ['rolling', 'none', false, 'medium'],
  ['rolling', 'personal', false, 'medium'],
  ['rolling', 'staff', false, 'medium'],
  ['secure-nfc', 'none', true, 'medium'],
  ['secure-nfc', 'personal', true, 'high'],
  ['secure-nfc', 'staff', true, 'medium'],
  ['secure-nfc', 'none', false, 'medium'],
  ['secure-nfc', 'personal', false, 'medium'],
  ['secure-nfc', 'staff', false, 'medium'],
  ['staff-pin', 'none', true, 'medium'],
  ['staff-pin', 'personal', true, 'medium'],
  ['staff-pin', 'staff', true, 'medium'],
  ['staff-pin', 'none', false, 'high'],
  ['staff-pin', 'personal', false, 'high'],
  ['staff-pin', 'staff', false, 'high'],
  ['polaris', 'none', true, 'high'],
  ['polaris', 'personal', true, 'high'],
  ['polaris', 'staff', true, 'high'],
  ['polaris', 'none', false, 'high'],
  ['polaris', 'personal', false, 'high'],
  ['polaris', 'staff', false, 'high'],
];

describe('levelOf', () => {
  it.each(CELLS)('%s + %s pin, badges %s is %s', (factor, pin, badgesEnabled, level) => {
    expect(levelOf({ factor, pin, badgesEnabled })).toBe(level);
  });

  it('covers 42 cells', () => {
    expect(CELLS).toHaveLength(42);
  });

  it('Polaris ID is top only with the passkey claim', () => {
    for (const badgesEnabled of [true, false]) {
      expect(levelOf({ factor: 'polaris', pin: 'none', badgesEnabled, passkey: true })).toBe('top');
      expect(levelOf({ factor: 'polaris', pin: 'none', badgesEnabled, passkey: false })).toBe(
        'high',
      );
    }
  });

  it('an unknown factor throws, never guesses', () => {
    const bad = {
      factor: 'magic' as AssuranceFactor,
      pin: 'personal' as const,
      badgesEnabled: true,
    };
    expect(() => levelOf(bad)).toThrow();
  });

  it('an undefined badge switch is treated as on, the lower level', () => {
    const badgesEnabled = undefined as unknown as boolean;
    expect(levelOf({ factor: 'staff-pin', pin: 'none', badgesEnabled })).toBe('medium');
    expect(levelOf({ factor: 'static', pin: 'staff', badgesEnabled })).toBe('medium');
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
    expect(meets('low', DEFAULT_MINIMUMS.signIn)).toBe(false);
    expect(meets('medium', DEFAULT_MINIMUMS.approve)).toBe(true);
  });

  it('a session may raise the minimum, never lower it', () => {
    expect(effectiveMinimum('medium', 'high')).toBe('high');
    expect(effectiveMinimum('high', 'low')).toBe('high');
    expect(effectiveMinimum('medium')).toBe('medium');
  });

  it('every minimum names an org setting', () => {
    for (const key of Object.values(MINIMUM_SETTING))
      expect(key in OrgSettingsSchema.shape).toBe(true);
  });
});

describe('needsStepUp', () => {
  it('a level minimum being lowered needs one; raised or equal does not', () => {
    for (const key of ['scan.levels.signIn', 'scan.levels.approve']) {
      expect(needsStepUp(key, 'high', 'medium')).toBe(true);
      expect(needsStepUp(key, 'medium', 'low')).toBe(true);
      expect(needsStepUp(key, 'low', 'medium')).toBe(false);
      expect(needsStepUp(key, 'medium', 'medium')).toBe(false);
    }
  });

  it('the badge switch needs one in either direction, not when unchanged', () => {
    expect(needsStepUp('scan.badges.enabled', false, true)).toBe(true);
    expect(needsStepUp('scan.badges.enabled', true, false)).toBe(true);
    expect(needsStepUp('scan.badges.enabled', true, true)).toBe(false);
  });

  it('accepting another code needs one; accepting fewer does not', () => {
    expect(needsStepUp('scan.acceptedCodes', ['live'], ['live', 'print'])).toBe(true);
    expect(needsStepUp('scan.acceptedCodes', ['live'], undefined)).toBe(true);
    expect(needsStepUp('scan.acceptedCodes', undefined, ['live'])).toBe(false);
    expect(needsStepUp('scan.levels.access', 'medium', 'low')).toBe(false);
  });

  it('override factor dynamic to any needs one; any to dynamic does not', () => {
    expect(needsStepUp('scan.overrideFactor', 'dynamic', 'any')).toBe(true);
    expect(needsStepUp('scan.overrideFactor', 'any', 'dynamic')).toBe(false);
    expect(needsStepUp('scan.overrideFactor', 'any', 'any')).toBe(false);
  });

  it('a larger override budget needs one; a smaller or equal does not', () => {
    expect(needsStepUp('scan.overrideBudgetPerHour', 20, 30)).toBe(true);
    expect(needsStepUp('scan.overrideBudgetPerHour', 20, 10)).toBe(false);
    expect(needsStepUp('scan.overrideBudgetPerHour', 20, 20)).toBe(false);
  });

  it('other keys and malformed values need none', () => {
    expect(needsStepUp('scan.pinOnly', true, false)).toBe(false);
    expect(needsStepUp('scan.levels.signIn', 'high', 'root')).toBe(false);
  });
});

describe('session and credential shapes', () => {
  it('refuses a client-chosen field', () => {
    const ok = { level: 'medium', via: { factor: 'rolling', pin: null } };
    expect(StaffAssuranceSchema.safeParse(ok).success).toBe(true);
    expect(StaffAssuranceSchema.safeParse({ ...ok, level: 'root' }).success).toBe(false);
  });

  it('a live step-up carries its deadline; one without still parses', () => {
    const base = { level: 'medium', via: { factor: 'rolling', pin: null } };
    const stepped = { ...base, stepLevel: 'high', stepUntil: 1_900_000_000_000 };
    expect(StaffAssuranceSchema.parse(stepped)).toEqual(stepped);
    expect(StaffAssuranceSchema.parse({ ...base, stepLevel: 'high' })).not.toHaveProperty(
      'stepUntil',
    );
    expect(StaffAssuranceSchema.safeParse({ ...stepped, stepUntil: -1 }).success).toBe(false);
    expect(StaffAssuranceSchema.safeParse({ ...stepped, stepUntil: 1.5 }).success).toBe(false);
  });

  it('the credential says which PIN, or none', () => {
    const chip = { factor: 'static', level: 'high' };
    expect(ScanCredentialSchema.safeParse({ ...chip, pin: 'personal' }).success).toBe(true);
    expect(ScanCredentialSchema.safeParse({ ...chip, pin: 'staff' }).success).toBe(true);
    expect(ScanCredentialSchema.safeParse({ ...chip, pin: null }).success).toBe(true);
    expect(ScanCredentialSchema.safeParse({ ...chip, pin: true }).success).toBe(false);
  });
});
