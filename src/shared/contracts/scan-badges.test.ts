import { describe, expect, it } from 'vitest';
import { ScanOutcomeSchema } from './scan.ts';
import {
  ApprovalLevelErrorSchema,
  BadgePinRequiredSchema,
  BadgePinSchema,
  BadgeReadSchema,
  BadgeSignInSchema,
  CreateStaffBadgeSchema,
  isWeakBadgePin,
  OverrideChallengeSchema,
  OverrideConfirmSchema,
  OverrideStartSchema,
  ScanApprovalReceiptSchema,
  ScanApprovalReceiptsSchema,
  ScanCredentialSchema,
  ScanDeviceNotMeSchema,
  SetBadgePinSchema,
  StaffStepUpSchema,
} from './scan-badges.ts';
import { ScanHelpResolveSchema } from './scan-help.ts';
import { ScanStaffSchema } from './scanners.ts';
import { OrgSettingsSchema } from './settings.ts';

const id = '0192f3a0-0000-7000-8000-000000000001';
const read = { code: 'PBR1Gabcdefgh12345678', method: 'camera' };

describe('BadgeReadSchema', () => {
  it('takes a code or a tag read', () => {
    expect(BadgeReadSchema.safeParse(read).success).toBe(true);
    expect(BadgeReadSchema.safeParse({ code: 'x', method: 'wedge' }).success).toBe(true);
  });

  it('refuses the portal live code (channel W)', () => {
    expect(
      BadgeReadSchema.safeParse({ code: 'PBR1Wabcdefgh12345678', method: 'camera' }).success,
    ).toBe(false);
  });

  it('refuses a manual pass id, a kind, a factor or a level', () => {
    expect(BadgeReadSchema.safeParse({ passId: id, method: 'manual' }).success).toBe(false);
    for (const extra of [{ factor: 'rolling' }, { level: 'high' }, { kind: 'rolling' }]) {
      expect(BadgeReadSchema.safeParse({ ...read, ...extra }).success).toBe(false);
    }
  });
});

describe('badge requests refuse client-stated facts', () => {
  it('sign-in, PIN and step-up are strict', () => {
    expect(BadgeSignInSchema.safeParse({ read }).success).toBe(true);
    expect(BadgeSignInSchema.safeParse({ read, level: 'high' }).success).toBe(false);
    expect(BadgeSignInSchema.safeParse({ read, pinOk: true }).success).toBe(false);
    expect(BadgePinSchema.safeParse({ challenge: id, pin: '123456' }).success).toBe(true);
    expect(
      BadgePinSchema.safeParse({ challenge: id, pin: '123456', factor: 'static' }).success,
    ).toBe(false);
    expect(StaffStepUpSchema.safeParse({ pin: '123456' }).success).toBe(true);
    expect(StaffStepUpSchema.safeParse({ read, pin: '123456' }).success).toBe(true);
    expect(StaffStepUpSchema.safeParse({ read, level: 'top' }).success).toBe(false);
    expect(OverrideConfirmSchema.safeParse({ read, pin: '123456' }).success).toBe(false);
    expect(OverrideConfirmSchema.safeParse({ read, level: 'high' }).success).toBe(false);
    expect(StaffStepUpSchema.safeParse({ challenge: 'c1', pin: '123456' }).success).toBe(true);
    expect(OverrideConfirmSchema.safeParse({ challenge: 'c1', pin: '123456' }).success).toBe(true);
    expect(StaffStepUpSchema.safeParse({ challenge: 'c1', read, pin: '123456' }).success).toBe(
      false,
    );
  });

  it.each([
    ['step-up', StaffStepUpSchema],
    ['override', OverrideConfirmSchema],
  ] as const)(
    '%s takes the read or the challenge with the PIN, never both or neither',
    (_n, schema) => {
      expect(schema.safeParse({ read }).success).toBe(true);
      expect(schema.safeParse({ challenge: 'c1', pin: '123456' }).success).toBe(true);
      expect(schema.safeParse({ read, challenge: 'c1', pin: '123456' }).success).toBe(false);
      expect(schema.safeParse({}).success).toBe(false);
      expect(schema.safeParse({ challenge: 'c1' }).success).toBe(false);
    },
  );

  it('BADGE_PIN_REQUIRED carries no name', () => {
    const body = { code: 'BADGE_PIN_REQUIRED', challenge: id, expiresAt: 1 };
    expect(BadgePinRequiredSchema.safeParse(body).success).toBe(true);
    expect(BadgePinRequiredSchema.safeParse({ ...body, name: 'Sam' }).success).toBe(false);
  });

  it('a decision below the minimum says what is needed', () => {
    const e = { code: 'APPROVAL_LEVEL', required: 'high', have: 'medium', stepUp: true };
    expect(ApprovalLevelErrorSchema.safeParse(e).success).toBe(true);
    expect(ApprovalLevelErrorSchema.safeParse({ ...e, have: 'root' }).success).toBe(false);
  });
});

describe('override', () => {
  it('starts from an act or an undo', () => {
    const act = {
      idempotencyKey: '0192f3a0-0000-7000-8000-000000000002',
      input: { code: 'abc', method: 'camera' },
      clientTs: 1,
      actionId: 'auto',
    };
    expect(OverrideStartSchema.safeParse({ kind: 'act', request: act }).success).toBe(true);
    expect(
      OverrideStartSchema.safeParse({
        kind: 'act',
        request: { ...act, approval: { pin: '123456' } },
      }).success,
    ).toBe(false);
    expect(
      OverrideStartSchema.safeParse({ kind: 'act', request: act, level: 'high' }).success,
    ).toBe(false);
  });

  it('refuses an origin with a code input and keeps it with a passId input', () => {
    const act = {
      idempotencyKey: '0192f3a0-0000-7000-8000-000000000002',
      input: { code: 'abc', method: 'camera' },
      clientTs: 1,
      actionId: 'auto',
      origin: { identifyId: id },
    };
    expect(OverrideStartSchema.safeParse({ kind: 'act', request: act }).success).toBe(false);
    const byPass = { ...act, input: { passId: id, method: 'manual' } };
    expect(OverrideStartSchema.safeParse({ kind: 'act', request: byPass }).success).toBe(true);
  });

  it('answers with a summary', () => {
    const summary = {
      action: 'Add 5',
      amount: 5,
      max: 3,
      reason: null,
      holder: 'Sam R.',
      device: 'Door 1',
    };
    expect(
      OverrideChallengeSchema.safeParse({ challenge: id, summary, expiresAt: 1 }).success,
    ).toBe(true);
  });
});

describe('credential chip', () => {
  it('is {factor, pin, level} and refuses extras', () => {
    const chip = { factor: 'rolling', pin: 'personal', level: 'high' };
    expect(ScanCredentialSchema.safeParse(chip).success).toBe(true);
    expect(ScanCredentialSchema.safeParse({ ...chip, name: 'x' }).success).toBe(false);
    expect(ScanOutcomeSchema.shape.credential.safeParse(chip).success).toBe(true);
  });
});

describe('admin and portal', () => {
  it('links by pass, or by template and member number', () => {
    expect(CreateStaffBadgeSchema.safeParse({ passId: id }).success).toBe(true);
    expect(CreateStaffBadgeSchema.safeParse({ templateId: id, memberId: 'M-1' }).success).toBe(
      true,
    );
    expect(CreateStaffBadgeSchema.safeParse({ passId: id, memberId: 'M-1' }).success).toBe(false);
  });

  it('refuses weak personal PINs', () => {
    for (const pin of ['111111', '123456', '654321', '000000'])
      expect(isWeakBadgePin(pin)).toBe(true);
    expect(isWeakBadgePin('135792')).toBe(false);
    expect(SetBadgePinSchema.safeParse({ current: '135792', pin: '123456' }).success).toBe(false);
    expect(SetBadgePinSchema.safeParse({ current: '135792', pin: '864209' }).success).toBe(true);
  });
});

describe('additions to existing contracts are optional', () => {
  it('keeps the staff row and the org settings valid without them', () => {
    const staff = {
      id,
      orgId: id,
      name: 'Sam',
      role: 'door',
      pinSetAt: 1,
      pinResetRequired: false,
      pinLockedToday: false,
      locked: false,
      disabledAt: null,
      today: 0,
      lastScan: null,
    };
    expect(ScanStaffSchema.safeParse(staff).success).toBe(true);
    expect(ScanStaffSchema.safeParse({ ...staff, badges: 1, badgePinSet: true }).success).toBe(
      true,
    );
  });

  it('a help resolve can go to the device', () => {
    const body = { outcome: 'come_here', version: 1, idempotencyKey: id };
    expect(ScanHelpResolveSchema.safeParse(body).success).toBe(true);
    expect(ScanHelpResolveSchema.safeParse({ ...body, denyReason: 'other' }).success).toBe(false);
  });

  it('settings default to badges off and Medium minimums', () => {
    const s = OrgSettingsSchema.parse({});
    expect(s['scan.badges.enabled']).toBe(false);
    expect(s['scan.levels.signIn']).toBe('medium');
    expect(s['scan.levels.approve']).toBe('medium');
    expect(s['scan.levels.access']).toBe('low');
    expect(s['scan.overrideFactor']).toBe('any');
    expect(s['scan.overrideBudgetPerHour']).toBe(20);
    expect(OrgSettingsSchema.safeParse({ 'scan.levels.access': 'high' }).success).toBe(false);
    expect(OrgSettingsSchema.safeParse({ 'scan.overrideBudgetPerHour': 61 }).success).toBe(false);
  });
});

describe('approver receipts on devices', () => {
  const receipt = {
    id,
    at: 1_900_000_000_000,
    passLabel: 'Season Pass',
    deviceName: 'Door 2',
    summary: {
      action: 'Let in again',
      amount: null,
      max: null,
      reason: 'Already scanned',
      holder: 'Ana P.',
      device: 'Door 2',
    },
    outcome: 'granted',
    level: 'high',
  };

  it('round-trips a receipt and a list', () => {
    expect(ScanApprovalReceiptSchema.parse(receipt)).toEqual(receipt);
    const list = {
      items: [
        receipt,
        { ...receipt, passLabel: null, outcome: 'used' },
        { ...receipt, outcome: 'expired' },
      ],
    };
    expect(ScanApprovalReceiptsSchema.parse(list)).toEqual(list);
  });

  it('refuses unknown outcomes, levels and fields', () => {
    expect(ScanApprovalReceiptSchema.safeParse({ ...receipt, outcome: 'open' }).success).toBe(
      false,
    );
    expect(ScanApprovalReceiptSchema.safeParse({ ...receipt, level: 'root' }).success).toBe(false);
    expect(ScanApprovalReceiptSchema.safeParse({ ...receipt, holderEmail: 'a@b.co' }).success).toBe(
      false,
    );
    const many = { items: Array.from({ length: 101 }, () => receipt) };
    expect(ScanApprovalReceiptsSchema.safeParse(many).success).toBe(false);
  });

  it('device Not me takes the personal PIN and nothing else', () => {
    expect(ScanDeviceNotMeSchema.parse({ pin: '482613' })).toEqual({ pin: '482613' });
    expect(ScanDeviceNotMeSchema.safeParse({}).success).toBe(false);
    expect(ScanDeviceNotMeSchema.safeParse({ pin: '482613', staffId: id }).success).toBe(false);
  });
});
