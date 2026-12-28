import { describe, expect, it } from 'vitest';
import {
  DOOR_SIGN_IN_ORG_ONLY,
  ScanningSessionSettingsAutoWriteSchema,
} from '../../../shared/contracts/scanning-sessions-doors.ts';
import { invalidDoorSignIn } from './door-sign-in-write.ts';

const failure = (body: unknown) => {
  const parsed = ScanningSessionSettingsAutoWriteSchema.safeParse(body);
  if (parsed.success) throw new Error('expected a refusal');
  return parsed.error;
};

describe('a door write of staffSignIn', () => {
  it('takes true and auto', () => {
    for (const staffSignIn of [true, 'auto'])
      expect(ScanningSessionSettingsAutoWriteSchema.safeParse({ staffSignIn }).success).toBe(true);
  });

  it('refuses false with SCAN_DOOR_SIGN_IN_ORG_ONLY', () => {
    const error = invalidDoorSignIn(failure({ staffSignIn: false, lookup: true }));
    expect(error?.code).toBe('SCAN_DOOR_SIGN_IN_ORG_ONLY');
    expect(error?.status).toBe(422);
    expect(error?.message).toBe(DOOR_SIGN_IN_ORG_ONLY);
  });

  it('leaves any other failure to the plain validation error', () => {
    expect(invalidDoorSignIn(failure({ lookup: 'yes' }))).toBeUndefined();
    expect(invalidDoorSignIn(new Error('x'))).toBeUndefined();
  });
});
