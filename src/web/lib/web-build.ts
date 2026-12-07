import { useSyncExternalStore } from 'react';

/** The id of the web build the Worker serves, on API responses (src/worker/platform/web-build.ts). */
export const WEB_BUILD_HEADER = 'x-passbook-web';

let stale = false;
let shown = false;
const listeners = new Set<() => void>();

/** The id this page loaded with (the shell's meta tag), or '' in dev. */
export function pageWebBuild(doc: Document = document): string {
  return doc.querySelector('meta[name="passbook-web"]')?.getAttribute('content') ?? '';
}

/**
 * Remembers that the Worker now serves another web build. Only a present id that differs counts;
 * once noted it stays until reload, so a response from the previous Worker during a rolling deploy
 * (no id, or the old one) cannot flip it back.
 */
export function noteWebBuild(headers: Headers, page: string = pageWebBuild()): void {
  const id = headers.get(WEB_BUILD_HEADER);
  if (id && page && id !== page) stale = true;
}

/** A route navigation began: the stale-app card replaces the page if a newer build was noted. */
export function showStaleOnNavigation(): void {
  if (!stale || shown) return;
  shown = true;
  for (const fn of listeners) fn();
}

export function useStaleShown(): boolean {
  return useSyncExternalStore(
    (fn) => {
      listeners.add(fn);
      return () => listeners.delete(fn);
    },
    () => shown,
    () => false,
  );
}

/** Tests only. */
export function resetWebBuild(): void {
  stale = false;
  shown = false;
}
