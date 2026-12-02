/**
 * A deploy replaces hashed chunks; reload once to pick up the new shell. Offline, a reload would
 * lose the shell: the route shows "Could not load this page" with Reload instead (RouteError).
 * Shared by the SPA and /scan. Never `preventDefault()` the event: Vite then resolves the failed
 * import to `undefined` and the router's lazy component throws `undefined[exportName ?? 'default']`.
 */
export function installChunkReload(): void {
  window.addEventListener('vite:preloadError', () => {
    if (!navigator.onLine) return;
    try {
      if (sessionStorage.getItem('chunk-reload')) return;
      sessionStorage.setItem('chunk-reload', '1');
    } catch {
      return;
    }
    window.location.reload();
  });

  window.setTimeout(() => {
    try {
      sessionStorage.removeItem('chunk-reload');
    } catch {
      // Storage blocked; nothing to clear.
    }
  }, 10_000);
}
