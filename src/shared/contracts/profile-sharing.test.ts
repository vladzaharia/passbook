import { describe, expect, it } from 'vitest';
import {
  PassCheckSchema,
  PassQuestionSchema,
  ProfileSharingPolicySchema,
  policyAllowsCheck,
  samePolicyVersion,
} from './profile-sharing.ts';

const raw = {
  policyId: 'policy',
  version: 1,
  familyId: 'family',
  recipientId: 'arc',
  audienceId: 'staff',
  audience: 'Staff',
  recipient: 'Arc',
  action: 'check_in',
  beneficiary: 'pass_beneficiary',
  assurance: 'self',
  use: 'once',
  channel: 'staff_view',
  durationSeconds: 3600,
  history: 'none',
  datePolicy: {
    ruleId: 'civil',
    version: 1,
    timeZone: 'America/Los_Angeles',
    jurisdiction: 'US-WA',
  },
  retention: 'Until the visit',
  updates: 'reauthorize',
  alternative: 'Staff review',
  allowedAskAt: ['when_added', 'first_scan'],
  allowedRequired: [true, false],
  purpose: 'day_pass_eligibility',
  outputs: ['full_name', 'age_range', 'city'],
};

describe('profile sharing policy', () => {
  it('accepts each independent timing and requirement setting', () => {
    const policy = ProfileSharingPolicySchema.parse(raw);
    for (const required of [true, false])
      for (const askAt of ['when_added', 'first_scan']) {
        const check = PassCheckSchema.parse({
          policyId: 'policy',
          policyVersion: 1,
          required,
          askAt,
        });
        expect(policyAllowsCheck(policy, check)).toBe(true);
        expect(
          PassQuestionSchema.safeParse({
            ...check,
            requestId: 'request',
            state: 'pending',
            next: 'review',
          }).success,
        ).toBe(true);
      }
    expect(
      policyAllowsCheck(policy, {
        policyId: 'policy',
        policyVersion: 2,
        required: true,
        askAt: 'when_added',
      }),
    ).toBe(false);
  });
  it('rejects unsupported or excessive terms', () => {
    for (const patch of [
      { outputs: ['unknown'] },
      { datePolicy: undefined },
      { outputs: ['birth_date'], datePolicy: undefined },
      { outputs: ['email'] },
      { outputs: ['city', 'address'] },
      { outputs: ['age_range', 'birth_date'] },
      { alternative: undefined },
      { purpose: 'visit_receipt', outputs: ['email'] },
      { history: 'permitted_portraits' },
    ])
      expect(ProfileSharingPolicySchema.safeParse({ ...raw, ...patch }).success).toBe(false);
    expect(
      ProfileSharingPolicySchema.safeParse({
        ...raw,
        purpose: 'visit_receipt',
        datePolicy: undefined,
        channel: 'email_delivery',
        outputs: ['email'],
        allowedRequired: [false],
        alternative: undefined,
      }).success,
    ).toBe(true);
  });
  it('rejects a compulsory email receipt at both policy and selection boundaries', () => {
    const receipt = {
      ...raw,
      purpose: 'visit_receipt',
      datePolicy: undefined,
      channel: 'email_delivery',
      outputs: ['email'],
      allowedRequired: [false],
      alternative: undefined,
    };
    const allowed = ProfileSharingPolicySchema.parse(receipt);
    expect(
      ProfileSharingPolicySchema.safeParse({ ...receipt, allowedRequired: [true] }).success,
    ).toBe(false);
    for (const askAt of ['first_scan', 'when_added'] as const) {
      const check = {
        policyId: allowed.policyId,
        policyVersion: allowed.version,
        askAt,
        required: false,
      };
      expect(policyAllowsCheck(allowed, check)).toBe(true);
      expect(policyAllowsCheck(allowed, { ...check, required: true })).toBe(false);
    }
  });
  it('accepts a separate necessary date-of-birth request', () => {
    expect(
      ProfileSharingPolicySchema.safeParse({
        ...raw,
        outputs: ['birth_date'],
        datePolicy: undefined,
        necessity: 'Required by law',
      }).success,
    ).toBe(true);
  });
  it('detects changes to an existing version', () => {
    const original = ProfileSharingPolicySchema.parse(raw);
    expect(samePolicyVersion(original, ProfileSharingPolicySchema.parse(raw))).toBe(true);
    expect(
      samePolicyVersion(original, ProfileSharingPolicySchema.parse({ ...raw, recipient: 'Other' })),
    ).toBe(false);
    expect(
      samePolicyVersion(original, ProfileSharingPolicySchema.parse({ ...raw, version: 2 })),
    ).toBe(false);
  });
});

it('requires explicit reviewed bounds for a desk skip and defaults to unwaivable', () => {
  const ordinary = ProfileSharingPolicySchema.parse(raw);
  expect(ordinary.deskSkip?.allowed ?? false).toBe(false);
  expect(
    ProfileSharingPolicySchema.safeParse({ ...raw, deskSkip: { allowed: true } }).success,
  ).toBe(false);
  expect(
    ProfileSharingPolicySchema.safeParse({
      ...raw,
      deskSkip: { allowed: true, maxDurationSeconds: 300, notAfter: 1900000000000 },
    }).success,
  ).toBe(true);
  expect(
    ProfileSharingPolicySchema.safeParse({
      ...raw,
      allowedRequired: [false],
      deskSkip: { allowed: true, maxDurationSeconds: 300, notAfter: 1900000000000 },
    }).success,
  ).toBe(false);
});
