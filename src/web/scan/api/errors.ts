import { ApiError, type ApiErrorInit } from '../../lib/errors.ts';
import { holdsSetupUrl } from '../input/setup-url.ts';
import type { ApprovalLevelProblem, Problem } from './problem.ts';

/** An `ApiError` that also carries the `Retry-After` of a 429 or 409, in ms. */
export class ScanApiError extends ApiError {
  readonly retryAfterMs: number | undefined;
  /** Why a 401 SCANNER_REVOKED: `unpaired` or `removed`. */
  readonly reason: string | undefined;
  /** APPROVAL_LEVEL: `stepUp` says a PIN or badge can reach the level. */
  readonly approval: ApprovalLevelProblem | undefined;
  constructor(
    init: ApiErrorInit & { reason?: string; approval?: ApprovalLevelProblem },
    retryAfterMs?: number,
  ) {
    super(init);
    this.name = 'ScanApiError';
    this.retryAfterMs = retryAfterMs;
    this.reason = init.reason;
    this.approval = init.approval;
  }
}

/**
 * A 409 for configuration drift reloads the session and retries once. The session read itself is
 * excluded: its refetch is that very request, so waiting on it would never end.
 */
export function canReload(
  deps: { refreshConfig?: () => Promise<void> },
  path: string,
  call: { signal?: AbortSignal },
): boolean {
  return Boolean(deps.refreshConfig) && !call.signal?.aborted && path.split('?')[0] !== '/session';
}

/** A setup card URL never leaves the device: refused before the request, as a not found. */
export function refuseSetupUrl(path: string, body: unknown): void {
  if (holdsSetupUrl([path, body])) throw new ScanApiError({ status: 404, code: 'not_found' });
}

/** The error for a failed response: the problem's own fields, or just the status when there is none. */
export function problemError(
  status: number,
  problem: Problem | null,
  retryAfterMs: number | undefined,
): ScanApiError {
  if (!problem)
    return new ScanApiError(
      { status, code: status >= 500 ? 'server_error' : 'request_failed' },
      retryAfterMs,
    );
  return new ScanApiError(
    {
      status,
      code: problem.code,
      ...(problem.title ? { title: problem.title } : {}),
      ...(problem.detail ? { detail: problem.detail } : {}),
      ...(problem.requestId ? { requestId: problem.requestId } : {}),
      ...(problem.fields ? { fields: problem.fields } : {}),
      ...(problem.reason ? { reason: problem.reason } : {}),
      ...(problem.approval ? { approval: problem.approval } : {}),
    },
    retryAfterMs,
  );
}
