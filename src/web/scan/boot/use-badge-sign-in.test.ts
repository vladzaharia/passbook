import { describe, expect, it } from 'vitest';
import { SCAN_BADGE_COPY as COPY } from '../../../shared/copy/scan-badges.ts';
import { refusalLine } from './use-badge-sign-in.ts';

describe('refusalLine', () => {
  it('a used code is a gold line (D12)', () => {
    expect(refusalLine('BADGE_CODE_USED', 0)).toEqual({ tone: 'warn', text: COPY.codeUsed });
  });

  it('an expired code adds the clock hint from the second miss (D10)', () => {
    expect(refusalLine('BADGE_CODE_EXPIRED', 1)).toEqual({ tone: 'warn', text: COPY.codeExpired });
    expect(refusalLine('ROLLING_EXPIRED', 2)?.text).toBe(
      `${COPY.codeExpired} ${COPY.codeExpiredClock}`,
    );
  });

  it('a wrong PIN is red', () => {
    expect(refusalLine('PIN_INVALID', 0)).toEqual({ tone: 'bad', text: COPY.wrongPin });
  });

  it('anything else ends on the stage', () => {
    expect(refusalLine('PIN_LOCKED', 0)).toBeNull();
    expect(refusalLine('BADGE_NOT_ACCEPTED', 0)).toBeNull();
  });
});
