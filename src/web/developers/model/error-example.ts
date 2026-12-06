import type { ErrorEntry } from './types.ts';

/** `Problem.type` is this plus the code (platform/errors-problem.ts); the page it names is the code's entry. */
export const PROBLEM_TYPE_BASE = 'https://passbook.mobile/developers/errors/';

const STATUS_TITLES: Record<number, string> = {
  400: 'Bad request',
  401: 'Unauthenticated',
  403: 'Forbidden',
  404: 'Not found',
  405: 'Method not allowed',
  409: 'Conflict',
  412: 'Precondition failed',
  413: 'Payload too large',
  415: 'Unsupported media type',
  422: 'Validation failed',
  429: 'Too many requests',
  500: 'Internal error',
  501: 'Not implemented',
  502: 'Bad gateway',
  503: 'Service unavailable',
};

/** One sentence by status for a code the guide has no entry for yet. */
const STATUS_FIX: Record<number, string> = {
  400: 'Correct the request and send it again.',
  401: 'Send a valid API key or sign in, then send the request again.',
  403: "Check the key's scopes and organization.",
  404: 'Check the id and the organization, then send the request again.',
  409: 'Read the current state, then send the request again.',
  422: 'Correct the fields named in issues and send the request again.',
  429: 'Wait for Retry-After, then send the request again.',
};

export function errorFix(fix: unknown, status: number | null): string {
  if (typeof fix === 'string' && fix) return fix;
  const s = status ?? 0;
  if (s >= 500)
    return 'Send the request again. If it keeps failing, quote the requestId to support.';
  return STATUS_FIX[s] ?? 'Check the request and send it again.';
}

export function errorWhat(when: unknown, status: number | null): string {
  if (typeof when === 'string' && when) return when;
  return (status ?? 0) >= 500
    ? 'The API could not complete the request.'
    : 'The API refused the request.';
}

/** The base members of the body the API returns for the code, with a sample request id. `detail` is the page's sentence; the API sends the message of the raise, and some codes add members. */
export function errorExample(e: ErrorEntry): Record<string, unknown> {
  const status = e.status ?? 500;
  return {
    ...base(e, status),
    ...(status === 422
      ? { issues: [{ path: 'name', message: 'Required', code: 'invalid_type' }] }
      : {}),
    requestId: '0193c1a2-7e4b-7c10-9a52-3f0d6b8e41aa',
  };
}

function base(e: ErrorEntry, status: number) {
  return {
    type: `${PROBLEM_TYPE_BASE}${e.code}`,
    title: STATUS_TITLES[status] ?? 'Error',
    status,
    code: e.code,
    detail: errorWhat(e.when, e.status),
  };
}
