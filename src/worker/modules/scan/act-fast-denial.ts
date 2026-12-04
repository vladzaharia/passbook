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

/**
 * The refusals a stale cache entry can cause: config and credential epochs, org status, scope. Staff
 * and actor bindings are re-read on every hit that decides on them, so those denials are the real answer.
 */
export const CACHE_CAUSED: ReadonlySet<string> = new Set(
  [...GRANT_DENIED].filter((code) => code !== 'SCAN_STAFF_CHANGED' && code !== 'ACTOR_CHANGED'),
);

const FINAL = new WeakSet<object>();
/** A refusal raised after the read or claim grant held is a race in this request: the guard cache did not cause it. */
export function finalRefusal<T>(refusal: T, held: boolean): T {
  if (held && typeof refusal === 'object' && refusal !== null) FINAL.add(refusal);
  return refusal;
}
export const isFinalRefusal = (error: unknown): boolean =>
  typeof error === 'object' && error !== null && FINAL.has(error);

/** The fast path's claim grant refused: the request runs again on the path that reads first. */
export class FastClaimDenied extends Error {
  readonly refusal: AppError;
  constructor(refusal: AppError) {
    super(refusal.message);
    this.refusal = refusal;
  }
}
