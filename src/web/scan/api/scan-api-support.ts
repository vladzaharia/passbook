import type { z } from 'zod';
import type { ScanAdminScopeSchema } from '../../../shared/contracts/scan.ts';

export { problemOf } from './problem.ts';

export interface ScanApiDeps {
  fetch?: typeof fetch;
  /** The scan session's CSRF secret, read per write. Undefined for a bearer or before the session. */
  csrf: () => string | undefined;
  scope?: () => AdminScope | undefined;
  /** Waits before the one retry of a 409. */
  sleep?: (ms: number) => Promise<void>;
  /** Refetches the scan session and its configuration (a 409 `SCAN_CONFIG_CHANGED` or `SCAN_STAFF_CHANGED`). */
  refreshConfig?: () => Promise<void>;
  /** The type this device believes it runs as; sent as `x-scan-type` on every request. */
  type?: () => string | undefined;
  /** A 409 came back: a copy of it, to see whether the device was switched. */
  typeChanged?: (res?: Response) => void;
}

export type AdminScope = z.infer<typeof ScanAdminScopeSchema>;
/** `problems` asks for the refusals and holds of the last 15 minutes instead of the newest scans. */
export type Call = {
  signal?: AbortSignal;
  problems?: boolean;
  /** `retry: false` never resends a 409 on its own: a send that spends a guess or a handle must not repeat. */
  retry?: false;
  /**
   * A body that carries a credential read or a PIN: never replayed by the client (no 409 retry),
   * no admin scope added, and the path stays out of error text (it can carry a challenge id).
   */
  sensitive?: boolean;
  /** Sees the problem body of a failed `sensitive` call (for `BADGE_PIN_REQUIRED`'s challenge). */
  errorBody?: (data: unknown) => void;
};

export const activityPath = (call?: Call): string =>
  call?.problems ? '/activity?problems=1' : '/activity';

export function retryAfterMs(res: Response): number | undefined {
  const raw = res.headers.get('retry-after');
  if (raw === null) return undefined;
  const seconds = Number(raw);
  if (Number.isFinite(seconds)) return Math.max(0, seconds * 1000);
  const at = Date.parse(raw);
  return Number.isNaN(at) ? undefined : Math.max(0, at - Date.now());
}

/** An admin names the org (and event, templates) on a GET as a query. */
export function scopeQuery(scope: AdminScope | undefined): string {
  if (!scope) return '';
  const q = new URLSearchParams({ orgId: scope.orgId });
  if (scope.eventId) q.set('eventId', scope.eventId);
  if (scope.setupId) q.set('setupId', scope.setupId);
  if (scope.templateIds?.length) q.set('templateIds', scope.templateIds.join(','));
  q.set('timeZone', scope.timeZone);
  return `?${q.toString()}`;
}

export const rosterQuery = (cursor: string | undefined, since: number | undefined): string => {
  const q = new URLSearchParams();
  if (cursor) q.set('cursor', cursor);
  if (since !== undefined) q.set('since', String(since));
  return q.size > 0 ? `?${q}` : '';
};

/** The device's one request function: the credential, the retries and the typed answer. */
export type ScanRequest = <S extends z.ZodType>(
  method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE',
  path: string,
  schema: S | null,
  body?: unknown,
  call?: Call,
) => Promise<z.infer<S>>;

/**
 * Adds the believed type to every request and reports a 409 or 403 answer (the switch reads its code). Never retried.
 * The live WebSocket and the pass preview send none; a missing header passes the fence.
 */
export function typedFetch(deps: ScanApiDeps) {
  const base = deps.fetch ?? ((...args: Parameters<typeof fetch>) => fetch(...args));
  return (async (input, init) => {
    const type = deps.type?.();
    const res = await base(
      input,
      type
        ? {
            ...init,
            headers: { ...(init?.headers as Record<string, string>), 'x-scan-type': type },
          }
        : init,
    );
    if (res.status === 409 || res.status === 403) deps.typeChanged?.(res.clone?.());
    return res;
  }) as typeof fetch;
}
