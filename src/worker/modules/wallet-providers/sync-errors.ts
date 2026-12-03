import { GoogleWalletError } from './google-errors.ts';
import { MAX_REVOKE_RATE_LIMIT_MS } from './retry-limits.ts';
import { WalletRuntimeError } from './runtime.ts';
import { SamsungNotificationError } from './samsung.ts';

/** Provider responses are reduced to this allowlisted, non-sensitive representation. */
export type WalletSyncReason =
  | 'rate_limited'
  | 'unavailable'
  | 'timeout'
  | 'unauthorized'
  | 'rejected'
  | 'invalid_response'
  | 'provider_error';

export interface WalletSyncFailure {
  reason: WalletSyncReason;
  disposition: 'retry' | 'failed' | 'uncertain';
  status: number | null;
  retryAfterMs: number | null;
  /** Google's own rate limit hint, unchanged by the attempt count; the breaker length follows it alone. */
  rateLimitHintMs?: number;
}

export const MAX_WALLET_SYNC_ATTEMPTS = 8;
export const MAX_SAMSUNG_SYNC_ATTEMPTS = 3;
const MAX_RETRY_MS = 300_000;

function retryDelay(attempt: number, requested?: number, maxMs = MAX_RETRY_MS): number {
  const exponential = Math.min(MAX_RETRY_MS, 1_000 * 2 ** Math.max(0, attempt - 1));
  // A provider hint can lengthen the backoff but never shorten it.
  return requested !== undefined && Number.isFinite(requested)
    ? Math.min(maxMs, Math.max(exponential, requested))
    : exponential;
}

function statusOf(status: number | undefined): number | null {
  return status !== undefined && Number.isInteger(status) && status >= 100 && status <= 599
    ? status
    : null;
}

/**
 * Classify only an error from a provider operation. Ambiguous requests are never retried while
 * their transport might still complete: the durable claim stays uncertain until reconciled.
 * In particular, a provider 5xx or an exception without a response is not reported as success.
 */
export function classifyWalletSyncFailure(
  provider: 'google' | 'samsung',
  attempt: number,
  error: unknown,
  operationKind?: string,
): WalletSyncFailure {
  const limit = provider === 'samsung' ? MAX_SAMSUNG_SYNC_ATTEMPTS : MAX_WALLET_SYNC_ATTEMPTS;
  const canRetry = Number.isSafeInteger(attempt) && attempt >= 1 && attempt < limit;
  if (error instanceof WalletRuntimeError) {
    return {
      reason: error.code === 'account_unavailable' ? 'unauthorized' : 'provider_error',
      disposition: error.ambiguous ? 'uncertain' : 'failed',
      status: null,
      retryAfterMs: null,
    };
  }
  if (provider === 'google' && error instanceof GoogleWalletError) {
    const status = statusOf(error.status);
    if (error.operation === 'oauth' && (error.code === 'timeout' || error.code === 'network')) {
      // Minting a token changes nothing at Google, so no request can be half done.
      return {
        reason: error.code === 'timeout' ? 'timeout' : 'unavailable',
        disposition: canRetry ? 'retry' : 'failed',
        status,
        retryAfterMs: canRetry ? retryDelay(attempt) : null,
      };
    }
    if (
      error.code === 'network' ||
      error.code === 'timeout' ||
      error.code === 'server_error' ||
      status === 408 ||
      (status !== null && status >= 500)
    ) {
      return {
        reason: status === 408 || error.code === 'timeout' ? 'timeout' : 'unavailable',
        disposition: 'uncertain',
        status,
        retryAfterMs: null,
      };
    }
    if (error.code === 'invalid_response' && error.operation === 'confirm') {
      // The read back of a revoke did not show it yet. The PUT is a full replace, so it is sent again.
      return {
        reason: 'invalid_response',
        disposition: canRetry ? 'retry' : 'failed',
        status,
        retryAfterMs: canRetry ? retryDelay(attempt) : null,
      };
    }
    if (error.code === 'rate_limited') {
      return {
        reason: 'rate_limited',
        disposition: canRetry ? 'retry' : 'failed',
        status,
        retryAfterMs: canRetry
          ? retryDelay(
              attempt,
              error.retryAfterMs,
              operationKind === 'revoke' ? MAX_REVOKE_RATE_LIMIT_MS : MAX_RETRY_MS,
            )
          : null,
        ...(error.retryAfterMs !== undefined && Number.isFinite(error.retryAfterMs)
          ? { rateLimitHintMs: error.retryAfterMs }
          : {}),
      };
    }
    if (error.code === 'unauthorized' && error.staleToken) {
      // The cached bearer was dropped; one retry mints a new one. A fresh token's 401 fails.
      return {
        reason: 'unauthorized',
        disposition: canRetry ? 'retry' : 'failed',
        status,
        retryAfterMs: canRetry ? retryDelay(attempt) : null,
      };
    }
    const reason: WalletSyncReason =
      error.code === 'unauthorized' ||
      error.code === 'forbidden' ||
      error.code === 'invalid_credentials'
        ? 'unauthorized'
        : error.code === 'invalid_response'
          ? 'invalid_response'
          : error.code === 'bad_request' ||
              error.code === 'invalid_input' ||
              error.code === 'not_found' ||
              error.code === 'conflict'
            ? 'rejected'
            : 'provider_error';
    return { reason, disposition: 'failed', status, retryAfterMs: null };
  }
  if (provider === 'samsung' && error instanceof SamsungNotificationError) {
    const status = statusOf(error.status);
    const reason: WalletSyncReason =
      error.kind === 'rate_limit'
        ? 'rate_limited'
        : error.kind === 'network' || error.kind === 'unavailable'
          ? 'unavailable'
          : error.kind === 'authentication'
            ? 'unauthorized'
            : error.kind === 'protocol'
              ? 'provider_error'
              : 'rejected';
    if (error.ambiguous) return { reason, disposition: 'uncertain', status, retryAfterMs: null };
    const retry = error.retryable && canRetry;
    return {
      reason,
      disposition: retry ? 'retry' : 'failed',
      status,
      retryAfterMs: retry ? retryDelay(attempt, error.retryAfterMs) : null,
    };
  }
  // Runtime failures can happen after bytes leave the worker. Never include their message, URL,
  // stack, request/response body, or credentials in a durable outcome or a log.
  return { reason: 'provider_error', disposition: 'uncertain', status: null, retryAfterMs: null };
}
