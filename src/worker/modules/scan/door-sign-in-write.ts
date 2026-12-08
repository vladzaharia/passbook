import { ZodError } from 'zod';
import { DOOR_SIGN_IN_ORG_ONLY } from '../../../shared/contracts/scanning-sessions-doors.ts';
import { ValidationError } from '../../platform/errors.ts';

/**
 * A route's `invalid` hook for a door's settings write in the auto shape
 * (`ScanningSessionSettingsAutoWriteSchema`): a door storing `staffSignIn: false` is 422
 * `SCAN_DOOR_SIGN_IN_ORG_ONLY` (D13: only the org loosens sign-in). Any other failure stays a plain
 * validation error.
 */
export function invalidDoorSignIn(error: unknown): ValidationError | undefined {
  if (!(error instanceof ZodError)) return undefined;
  const issue = error.issues.find((i) => i.path.at(-1) === 'staffSignIn');
  if (!issue) return undefined;
  return new ValidationError(
    issue.message,
    [{ path: issue.path.map(String).join('.'), message: issue.message, code: issue.code }],
    'SCAN_DOOR_SIGN_IN_ORG_ONLY',
  );
}

/** The legacy create and edit paths: a door storing `staffSignIn: false` is refused (D13). Absent or true passes. */
export function refuseDoorSignInOff(settings: { staffSignIn?: boolean } | undefined): void {
  if (settings?.staffSignIn !== false) return;
  throw new ValidationError(
    DOOR_SIGN_IN_ORG_ONLY,
    [{ path: 'settings.staffSignIn', message: DOOR_SIGN_IN_ORG_ONLY, code: 'custom' }],
    'SCAN_DOOR_SIGN_IN_ORG_ONLY',
  );
}
