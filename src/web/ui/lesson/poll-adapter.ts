import type { QueryClient } from '@tanstack/react-query';
import type { EntityAdapter, EntityScope } from './adapter.ts';

/** How often a polled kind is fetched while a check reads it. */
export const POLL_MS = 3_000;

/**
 * An adapter whose rows change on another screen (the scanner is its own page). While a check
 * keeps reading it, the list is fetched again every `POLL_MS`; the fresh answer lands in the
 * lesson's key, which the adapter lists in `roots`, so the observer re-runs the check.
 */
export function polled(base: EntityAdapter, ms = POLL_MS): EntityAdapter {
  const timers = new Map<string, ReturnType<typeof setTimeout>>();
  return {
    roots: base.roots,
    read(qc: QueryClient, scope: EntityScope) {
      if (!timers.has(scope.orgId)) {
        timers.set(
          scope.orgId,
          setTimeout(() => {
            timers.delete(scope.orgId);
            void base
              .refresh(qc, scope)
              // biome-ignore lint/suspicious/noConsole: the web has no client log; this is the one stable code
              .catch((err: unknown) => console.warn('lessons.poll_failed', err));
          }, ms),
        );
      }
      return base.read(qc, scope);
    },
    refresh: base.refresh,
  };
}
