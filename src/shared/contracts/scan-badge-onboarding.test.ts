import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import {
  BADGE_ERROR_CODES,
  BadgeNotMeRequestSchema,
  BadgeOnboardingSchema,
  LinkStaffBadgeResponseSchema,
  MyBadgeOnboardingSchema,
  MyBadgesSchema,
  SetBadgePinSchema,
  SetupCodeIssueSchema,
  StaffBadgeListSchema,
  StaffBadgePreviewSchema,
  StaffBadgeSchema,
} from './scan-badges.ts';
import { ScanStaffSchema } from './scanners.ts';

const id = '0192f3a0-0000-7000-8000-000000000001';
const SAMPLE_CODE = 'ABCD-EFGH';

describe('PUT /me/badges/{staffId}/pin', () => {
  it('first set takes the setup code; change takes the current PIN', () => {
    expect(
      SetBadgePinSchema.safeParse({ badgeId: id, setupCode: SAMPLE_CODE, pin: '864209' }).success,
    ).toBe(true);
    expect(SetBadgePinSchema.safeParse({ current: '135792', pin: '864209' }).success).toBe(true);
  });

  it('has no staff-PIN arm and takes no client-stated facts', () => {
    const base = { badgeId: id, setupCode: SAMPLE_CODE, pin: '864209' };
    expect(SetBadgePinSchema.safeParse({ staffPin: '135792', pin: '864209' }).success).toBe(false);
    expect(SetBadgePinSchema.safeParse({ ...base, current: '135792' }).success).toBe(false);
    for (const extra of [{ level: 'high' }, { mode: 'test' }, { factor: 'pin' }, { first: true }])
      expect(SetBadgePinSchema.safeParse({ ...base, ...extra }).success).toBe(false);
    expect(SetBadgePinSchema.safeParse({ ...base, setupCode: 'ab' }).success).toBe(false);
  });
});

describe('setup code issue', () => {
  it('is strict and a replay is null', () => {
    expect(
      SetupCodeIssueSchema.safeParse({ setupCode: SAMPLE_CODE, setupExpiresAt: 1 }).success,
    ).toBe(true);
    expect(SetupCodeIssueSchema.safeParse({ setupCode: null, setupExpiresAt: 1 }).success).toBe(
      true,
    );
    expect(
      SetupCodeIssueSchema.safeParse({ setupCode: SAMPLE_CODE, setupExpiresAt: 1, hash: 'x' })
        .success,
    ).toBe(false);
  });
});

describe('onboarding reads', () => {
  it('admin state takes no extras and the holder read has the next step', () => {
    const state = {
      state: 'invited',
      invitedAt: 1,
      inviteCount: 1,
      claimedAt: null,
      pinSetAt: null,
      wallet: { devices: 0, takeovers: 0 },
      firstSignInAt: null,
      setupExpiresAt: 2,
      review: false,
    };
    expect(BadgeOnboardingSchema.safeParse(state).success).toBe(true);
    expect(BadgeOnboardingSchema.safeParse({ ...state, state: 'done' }).success).toBe(false);
    expect(BadgeOnboardingSchema.safeParse({ ...state, setupCode: SAMPLE_CODE }).success).toBe(
      false,
    );
    const mine = { next: 'pin', setupCodeExpiresAt: 2, hasTag: false };
    expect(MyBadgeOnboardingSchema.safeParse(mine).success).toBe(true);
    expect(MyBadgeOnboardingSchema.safeParse({ ...mine, next: 'ready' }).success).toBe(false);
  });

  it('not-me names the badge and is strict', () => {
    expect(BadgeNotMeRequestSchema.safeParse({ badgeId: id }).success).toBe(true);
    expect(BadgeNotMeRequestSchema.safeParse({ badgeId: id, pin: '135792' }).success).toBe(false);
  });

  it('adds the new error codes', () => {
    for (const c of ['SETUP_CODE_EXPIRED', 'SETUP_CODE_INVALID', 'BADGE_PASS_NO_HOLDER'])
      expect(BADGE_ERROR_CODES).toContain(c);
  });
});

/** Every key a read schema may carry that looks like a credential, with the reason it is safe. */
const ALLOWED_KEYS: Record<string, string> = {
  pinSet: 'boolean: whether a personal PIN exists',
  pinSetAt: 'timestamp of the first set',
  badgePinSet: 'boolean on the staff row',
  pinResetRequired: 'boolean on the staff row',
  pinLockedToday: 'boolean on the staff row',
  setupCodeExpiresAt: 'timestamp only, never the code',
};

const keysOf = (node: unknown, out: Set<string> = new Set()): Set<string> => {
  if (Array.isArray(node)) for (const n of node) keysOf(n, out);
  else if (node && typeof node === 'object') {
    for (const [k, v] of Object.entries(node)) {
      if (k === 'properties' && v && typeof v === 'object')
        for (const p of Object.keys(v)) out.add(p);
      keysOf(v, out);
    }
  }
  return out;
};

describe('no setup code, PIN or secret in a read schema', () => {
  const READS: Record<string, z.ZodType> = {
    StaffBadgeSchema,
    StaffBadgeListSchema,
    StaffBadgePreviewSchema,
    MyBadgesSchema,
    BadgeOnboardingSchema,
    MyBadgeOnboardingSchema,
    ScanStaffSchema,
  };

  it('fails on a key matching pin, code or secret outside the allowlist', () => {
    for (const [name, schema] of Object.entries(READS)) {
      const json = z.toJSONSchema(schema, { unrepresentable: 'any', io: 'output' });
      const bad = [...keysOf(json)].filter(
        (k) => /pin|code|secret/i.test(k) && !(k in ALLOWED_KEYS),
      );
      expect(bad, name).toEqual([]);
    }
  });

  it('the issue response is the only shape that carries the code', () => {
    const issue = keysOf(z.toJSONSchema(LinkStaffBadgeResponseSchema, { io: 'output' }));
    expect(issue.has('setupCode')).toBe(true);
    for (const [name, schema] of Object.entries(READS))
      expect(
        keysOf(z.toJSONSchema(schema, { unrepresentable: 'any', io: 'output' })).has('setupCode'),
        name,
      ).toBe(false);
  });
});
