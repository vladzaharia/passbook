import { isApiError } from '../lib/errors.ts';

/** The entitlement key a plan-gated refusal names. */
export function gatedFeature(error: unknown): string | undefined {
  if (!isApiError(error)) return undefined;
  const key = error.feature;
  if (error.code !== 'FEATURE_NOT_INCLUDED' && !key) return undefined;
  return key || undefined;
}

/** True when the browser or the request says there is no network. */
export function isOffline(error: unknown): boolean {
  if (typeof navigator !== 'undefined' && navigator.onLine === false) return true;
  if (isApiError(error)) return error.status === 0;
  return error instanceof TypeError && /fetch|network/i.test(error.message);
}

/** A failure the Workbench's own copy does not cover: plan-gated, not found, throttled, unavailable. */
export function isClassified(error: unknown): boolean {
  const status = isApiError(error) ? error.status : 0;
  return !!gatedFeature(error) || status === 404 || status === 429 || status === 503;
}
