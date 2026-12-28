/** HTTP and network errors to the machine's `fail` (SA 2.8, AC 5). */
import { ApiError } from '../../lib/errors.ts';
import type { FailInfo } from '../machine/ports.ts';
import { ScanApiError } from './errors.ts';

/**
 * `principal` tells a scanner's 401 (the credential was revoked or expired) from an admin's (the
 * session ended). A scanner whose cookie is gone altogether is signed out: the boot shows pairing.
 */
export function toFail(error: unknown, principal: 'scanner' | 'admin' = 'scanner'): FailInfo {
  if (error instanceof DOMException && error.name === 'AbortError') return { error: 'timeout' };
  if (!(error instanceof ApiError))
    return error instanceof TypeError ? { error: 'network' } : { error: 'server' };
  switch (error.status) {
    case 0:
      return { error: 'network' };
    case 401:
      if (principal === 'admin' || error.code === 'SCANNER_UNAUTHENTICATED')
        return { error: 'signed_out' };
      if (error.code === 'REACH_CONFIRM_REQUIRED' || error.code === 'APPROVAL_PIN_REQUIRED')
        return { error: 'pin_required' };
      return { error: 'revoked' };
    case 403:
      if (error.code === 'ORG_INACTIVE' || error.code === 'ORG_SUSPENDED')
        return { error: 'suspended' };
      if (error.code === 'SCREEN_NETWORK') return { error: 'wrong_network' };
      if (error.code === 'STAFF_REQUIRED') return { error: 'staff_required' };
      if (error.code === 'IDENTIFY_NOT_ALLOWED' || error.code === 'IDENTIFY_DEVICE')
        return { error: 'forbidden', code: error.code };
      return { error: 'forbidden' };
    case 409:
      if (error.code === 'SCAN_PASS_CHANGED' || error.code === 'PROFILE_REVIEW_REQUIRED')
        return { error: 'server', code: error.code };
      // The signed-in staff member changed; the PIN prompt follows. Other 409s are retried upstream.
      return error.code === 'SCAN_STAFF_CHANGED'
        ? { error: 'staff_required' }
        : { error: 'server' };
    case 400: {
      // A Manager's PIN that did not match: the count is the lockout's own.
      if (error.code !== 'PIN_INVALID') return { error: 'server' };
      const left = Number(error.fields.triesLeft);
      return { error: 'pin_invalid', triesLeft: Number.isFinite(left) ? left : 0 };
    }
    case 422:
      // A reused key answered 409 before 2026-11-22 and answers 422 after; both are the same failure.
      return error.code === 'IDEMPOTENCY_KEY_REUSED' ? { error: 'server' } : { error: 'forbidden' };
    case 429: {
      if (error.fields.pin === 'locked')
        return error instanceof ScanApiError && error.retryAfterMs !== undefined
          ? { error: 'pin_locked', retryAfterMs: error.retryAfterMs }
          : { error: 'pin_locked' };
      const wait = error instanceof ScanApiError ? error.retryAfterMs : undefined;
      return wait === undefined
        ? { error: 'rate_limited' }
        : { error: 'rate_limited', retryAfterMs: wait };
    }
    default:
      return error.status >= 500 && error.requestId
        ? { error: 'server', requestId: error.requestId }
        : { error: 'server' };
  }
}
