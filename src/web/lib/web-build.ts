import type { AnyRouter } from '@tanstack/react-router';
import { useSyncExternalStore } from 'react';
import { WEB_BUILD_HEADER, WEB_BUILD_META } from '@/shared/web-build.ts';

let stale = false;
let shown = false;
const listeners = new Set<() => void>();

/** The id this page loaded with (the shell's meta tag), or '' in dev. */
export function pageWebBuild(doc: Document = document): string {
  return doc.querySelector(`meta[name="${WEB_BUILD_META}"]`)?.getAttribute('content') ?? '';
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

/** A route navigation began: the stale-app card replaces the page if a newer build was noted. Offline, a reload would lose the shell, so nothing shows. */
export function showStaleOnNavigation(): void {
  if (!stale || shown || !navigator.onLine) return;
  shown = true;
  for (const fn of listeners) fn();
}

/** The router's navigation hook; the app and its test share it. */
export function watchStaleNavigation(router: Pick<AnyRouter, 'subscribe'>): void {
  router.subscribe('onBeforeNavigate', (e) => e.pathChanged && showStaleOnNavigation());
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
