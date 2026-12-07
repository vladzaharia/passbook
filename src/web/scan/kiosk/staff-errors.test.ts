import { describe, expect, it } from 'vitest';
import { KIOSK_COPY } from '../../../shared/copy/scan-kiosk.ts';
import { ScanApiError } from '../api/scan-api.ts';
import { staffErrorOf, staffErrorText } from './staff-errors.ts';

const S = KIOSK_COPY.staff;

describe('staff error copy', () => {
  it('has one short sentence for each server code', () => {
    const codes = [
      'KIOSK_PIN_LOCKED',
      'KIOSK_STAFF_SIGN_IN_OFF',
      'KIOSK_PIN_RESET',
      'KIOSK_PAUSED',
      'KIOSK_NETWORK',
      'KIOSK_NOT_ALLOWED',
      'KIOSK_NO_REFUSAL',
      'KIOSK_REFUSAL_NOT_OVERRIDABLE',
      'PIN_INVALID',
    ];
    const lines = codes.map(staffErrorText);
    expect(new Set(lines).size).toBe(codes.length);
    for (const line of lines) {
      expect(line).not.toBe(S.failed);
      expect(line.endsWith('.')).toBe(true);
    }
  });

  it('reuses the words the server sends for a locked PIN and for sign-in off', () => {
    expect(staffErrorText('KIOSK_PIN_LOCKED')).toBe(S.pinLocked);
    expect(staffErrorText('KIOSK_STAFF_SIGN_IN_OFF')).toBe(S.signInOff);
  });

  it('says a too-low role needs someone senior, and a lost sign-in needs the PIN again', () => {
    expect(staffErrorText('KIOSK_NOT_ALLOWED')).toBe(S.tooLow);
    expect(staffErrorText('STAFF_REQUIRED')).toBe(S.signInAgain);
    expect(S.signInAgain).not.toBe(S.tooLow);
  });

  it('falls back for anything else, from a thrown error too', () => {
    expect(staffErrorText('nope')).toBe(S.failed);
    expect(staffErrorOf(new Error('x'))).toBe(S.failed);
    expect(staffErrorOf(new ScanApiError({ status: 409, code: 'KIOSK_PAUSED', detail: 'x' }))).toBe(
      S.paused,
    );
  });
});
