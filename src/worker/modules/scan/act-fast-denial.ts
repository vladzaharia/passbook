import type { AppError } from '../../platform/errors.ts';

/** What a refused claim grant raises for a scanner that is no longer who the guard saw. */
export const GRANT_DENIED: ReadonlySet<string> = new Set([
  'ORG_ACCESS_CHANGED',
  'SCANNER_REPAIR',
  'ACTOR_CHANGED',
  'SCAN_CONFIG_CHANGED',
  'SCAN_STAFF_CHANGED',
  'SANDBOX_TEST_ONLY',
  'AUTHORITY_DENIED',
]);

/** The fast path's claim grant refused: the request runs again on the path that reads first. */
export class FastClaimDenied extends Error {
  readonly refusal: AppError;
  constructor(refusal: AppError) {
    super(refusal.message);
    this.refusal = refusal;
  }
}
