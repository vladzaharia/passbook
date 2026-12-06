/** The error card's code table: one row per page, and the statuses that borrow a row. Copy lives in copy/error-card.ts. */

export const ERROR_SLUGS = [
  'bad-request',
  'sign-in',
  'not-allowed',
  'not-found',
  'wrong-method',
  'timeout',
  'conflict',
  'gone',
  'too-large',
  'invalid',
  'too-many',
  'unavailable-legal',
  'our-fault',
  'not-built',
  'bad-gateway',
  'back-soon',
  'gateway-timeout',
  'offline',
  'maintenance',
  'session-expired',
  'old-browser',
  'stale-app',
  'unknown',
] as const;

export type ErrorSlug = (typeof ERROR_SLUGS)[number];

/** How a row retries: back off by itself, hold until Retry-After, wait for a return time, wait for the network. */
export type RetryMode = 'auto' | 'wait' | 'until' | 'online';

export interface ErrorRow {
  slug: ErrorSlug;
  /** The HTTP status; null for the client-only pages. */
  code: number | null;
  /** The stable code the app sends, or the one proposed where it does not emit yet. */
  appCode: string;
  /** The chip on the face of a status-less page. */
  chip?: string;
  retry?: RetryMode;
}

const row = (
  slug: ErrorSlug,
  code: number | null,
  appCode: string,
  extra: { chip?: string; retry?: RetryMode } = {},
): ErrorRow => ({ slug, code, appCode, ...extra });

export const ERROR_ROWS: readonly ErrorRow[] = [
  row('bad-request', 400, 'BAD_REQUEST'),
  row('sign-in', 401, 'UNAUTHENTICATED'),
  row('not-allowed', 403, 'FORBIDDEN'),
  row('not-found', 404, 'NOT_FOUND'),
  row('wrong-method', 405, 'HTTP_ERROR'),
  row('timeout', 408, 'timeout'),
  row('conflict', 409, 'CONFLICT'),
  row('gone', 410, 'VERSION_PURGED'),
  row('too-large', 413, 'PAYLOAD_TOO_LARGE'),
  row('invalid', 422, 'VALIDATION'),
  row('too-many', 429, 'RATE_LIMITED', { retry: 'wait' }),
  row('unavailable-legal', 451, 'UNAVAILABLE_LEGAL'),
  row('our-fault', 500, 'INTERNAL'),
  row('not-built', 501, 'NOT_IMPLEMENTED'),
  row('bad-gateway', 502, 'UPSTREAM', { retry: 'auto' }),
  row('back-soon', 503, 'UNAVAILABLE', { retry: 'auto' }),
  row('gateway-timeout', 504, 'GATEWAY_TIMEOUT', { retry: 'auto' }),
  row('offline', null, 'network', { chip: 'OFFLINE', retry: 'online' }),
  row('maintenance', null, 'MAINTENANCE', { chip: 'MAINTENANCE', retry: 'until' }),
  row('session-expired', null, 'session_expired', { chip: 'SESSION' }),
  row('old-browser', null, 'old_browser', { chip: 'BROWSER' }),
  row('stale-app', null, 'invalid_response', { chip: 'UPDATE' }),
  row('unknown', null, 'HTTP_ERROR', { chip: 'ERROR' }),
];

const BY_SLUG = new Map<string, ErrorRow>(ERROR_ROWS.map((r) => [r.slug, r]));

/** Statuses with no page of their own. */
export const ERROR_ALIASES: Readonly<Record<number, ErrorSlug>> = {
  412: 'conflict',
  423: 'conflict',
  428: 'conflict',
  414: 'bad-request',
  415: 'bad-request',
  431: 'bad-request',
  421: 'not-found',
  520: 'bad-gateway',
  521: 'bad-gateway',
  522: 'bad-gateway',
  523: 'bad-gateway',
  525: 'bad-gateway',
  526: 'bad-gateway',
  524: 'gateway-timeout',
};

const UNKNOWN = BY_SLUG.get('unknown') as ErrorRow;

/** The row for a slug or an HTTP status (0 is a request that never answered). */
export function resolve(status: number | string): ErrorRow {
  if (typeof status === 'string') {
    const bySlug = BY_SLUG.get(status);
    if (bySlug) return bySlug;
  }
  const n = Number(status);
  const exact = ERROR_ROWS.find((r) => r.code === n);
  if (exact) return exact;
  const alias = ERROR_ALIASES[n];
  if (alias) return BY_SLUG.get(alias) as ErrorRow;
  if (n === 0) return BY_SLUG.get('offline') as ErrorRow;
  if (n >= 500 && n <= 599) return BY_SLUG.get('our-fault') as ErrorRow;
  return UNKNOWN;
}
