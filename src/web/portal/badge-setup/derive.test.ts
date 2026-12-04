import { describe, expect, it } from 'vitest';
import { ApiError } from '../../lib/errors.ts';
import {
  type MyBadge,
  needsSetup,
  pinFailure,
  resumeStep,
  setupUrl,
  stepAfter,
  stepBefore,
} from './derive.ts';

const ID = '0192f3a0-7c1a-7000-8000-000000000001';
const badge = (
  next: 'claim' | 'pin' | 'wallet' | 'done',
  extra: Partial<MyBadge> = {},
): MyBadge => ({
  badgeId: ID,
  staffId: ID,
  orgName: 'Org',
  role: 'door',
  passId: ID,
  pinSet: next === 'wallet' || next === 'done',
  active: true,
  mode: 'live',
  onboarding: { next, setupCodeExpiresAt: null, hasTag: false },
  ...extra,
});

const apiError = (code: string, retryAfter?: number) =>
  new ApiError({ status: retryAfter ? 429 : 400, code, ...(retryAfter ? { retryAfter } : {}) });

describe('resumeStep', () => {
  it('goes to the first unmet step', () => {
    expect(resumeStep(badge('pin'), false)).toBe('code');
    expect(resumeStep(badge('pin'), true)).toBe('pin');
    expect(resumeStep(badge('wallet'), true)).toBe('wallet');
    expect(resumeStep(badge('done'), false)).toBe('done');
    expect(resumeStep(badge('claim'), true)).toBe('badge');
  });
  it('stays on the first step for an inactive badge', () => {
    expect(resumeStep(badge('pin', { active: false }), true)).toBe('badge');
  });
});

describe('stepAfter and stepBefore', () => {
  it('Next from the badge step resumes; later steps go one on', () => {
    expect(stepAfter('badge', badge('wallet'), false)).toBe('wallet');
    expect(stepAfter('code', badge('pin'), true)).toBe('pin');
    expect(stepAfter('wallet', badge('wallet'), false)).toBe('app');
    expect(stepAfter('app', badge('wallet'), false)).toBe('done');
  });
  it('Back skips the steps the badge does not need', () => {
    expect(stepBefore('badge', badge('pin'), false)).toBeNull();
    expect(stepBefore('pin', badge('pin'), false)).toBe('badge');
    expect(stepBefore('pin', badge('pin'), true)).toBe('code');
    expect(stepBefore('wallet', badge('wallet'), false)).toBe('badge');
  });
});

describe('needsSetup', () => {
  it('is for active Live badges not done', () => {
    expect(needsSetup(badge('pin'))).toBe(true);
    expect(needsSetup(badge('done'))).toBe(false);
    expect(needsSetup(badge('pin', { mode: 'test' }))).toBe(false);
    expect(needsSetup(badge('pin', { active: false }))).toBe(false);
  });
});

describe('setupUrl', () => {
  it('is the route with the badge and nothing else', () => {
    const url = setupUrl('https://passbook.example', ID);
    expect(url).toBe(`https://passbook.example/account/badges/setup?badge=${ID}`);
    expect(url).not.toContain('#');
  });
});

describe('pinFailure', () => {
  it('sends a code failure back to the Code step', () => {
    expect(pinFailure(apiError('SETUP_CODE_INVALID'))).toEqual({
      line: 'Code not valid.',
      step: 'code',
    });
    expect(pinFailure(apiError('SETUP_CODE_EXPIRED')).step).toBe('code');
  });
  it('names the time a locked PIN frees', () => {
    const f = pinFailure(apiError('PIN_LOCKED', 600), Date.UTC(2026, 11, 4, 20, 0));
    expect(f.step).toBe('pin');
    expect(f.line).toMatch(/^Too many tries\. Try again at 12:10\s?PM\.$/);
  });
  it('names the lock time in the org zone when one is known', () => {
    const at = Date.UTC(2026, 11, 4, 20, 0);
    expect(pinFailure(apiError('PIN_LOCKED', 600), at, 'America/New_York').line).toMatch(
      /at 3:10\s?PM\.$/,
    );
  });
  it('keeps a weak PIN on its step and sends a changed badge to the first', () => {
    expect(pinFailure(apiError('PIN_WEAK')).step).toBe('pin');
    expect(pinFailure(apiError('BADGE_CHANGED')).step).toBe('badge');
    expect(pinFailure(apiError('BADGE_NOT_FOUND')).step).toBe('badge');
  });
  it('falls back to one line', () => {
    expect(pinFailure(new Error('x')).line).toBe('Could not set PIN. Try again.');
  });
});
