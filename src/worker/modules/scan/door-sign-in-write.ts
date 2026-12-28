import { ZodError } from 'zod';
import { ValidationError } from '../../platform/errors.ts';

/**
 * Kept out of the error catalog (a constant, not a literal in the raise) until a route returns it:
 * the refusal ships with the auto door write route in P1-e, which adds its error-guide entry.
 */
const DOOR_SIGN_IN_ORG_ONLY = 'SCAN_DOOR_SIGN_IN_ORG_ONLY';

/**
 * A route's `invalid` hook for a door's settings write in the auto shape
 * (`ScanningSessionSettingsAutoWriteSchema`): a door storing `staffSignIn: false` is 422
 * `DOOR_SIGN_IN_ORG_ONLY` (D13: only the org loosens sign-in). Any other failure stays a plain
 * validation error.
 */
export function invalidDoorSignIn(error: unknown): ValidationError | undefined {
  if (!(error instanceof ZodError)) return undefined;
  const issue = error.issues.find((i) => i.path.at(-1) === 'staffSignIn');
  if (!issue) return undefined;
  return new ValidationError(
    issue.message,
    [{ path: issue.path.map(String).join('.'), message: issue.message, code: issue.code }],
    DOOR_SIGN_IN_ORG_ONLY,
  );
}
