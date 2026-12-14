import { describe, expect, it } from 'vitest';
import { COPY } from '../../../../shared/tours/lessons/invite-a-member/copy.ts';
import { ApiError } from '../../../lib/errors.ts';
import { practiceChips, practiceEmailError, practiceSendError } from './practice-invite.ts';

const chip = (email: string) => ({ email, valid: true });

describe('practice invite', () => {
  it('accepts exactly the practice address', () => {
    expect(practiceEmailError(practiceChips())).toBeUndefined();
  });
  it('blocks another address, several, and none', () => {
    expect(practiceEmailError([chip('someone@corp.test')])).toBe(COPY.invite.onlyOne);
    expect(practiceEmailError([chip(COPY.email), chip('b@example.com')])).toBe(COPY.invite.onlyOne);
    expect(practiceEmailError([])).toBe(COPY.invite.onlyOne);
  });
  it('refuses outside Test, even for the practice address', () => {
    expect(practiceEmailError(practiceChips(), 'live')).toBe(COPY.invite.needsTest);
    expect(practiceEmailError(practiceChips(), 'test')).toBeUndefined();
  });
  it('explains a pending invitation left by an earlier run', () => {
    const e = new ApiError({ status: 409, code: 'INVITATION_PENDING' });
    expect(practiceSendError(e)).toBe(COPY.invite.pending);
    expect(practiceSendError(new Error('x'))).toBeUndefined();
  });
});
