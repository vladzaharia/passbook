/**
 * A deploy replaces hashed chunks; reload once to pick up the new shell. Offline, a reload would
 * lose the shell: the route shows "Could not load this page" with Reload instead (RouteError).
 * Shared by the SPA and /scan. Never `preventDefault()` a failed module: Vite then resolves the
 * import to `undefined` and the router's lazy component throws `undefined[exportName ?? 'default']`.
 */
export function installChunkReload(): void {
  window.addEventListener('vite:preloadError', (event) => {
    // A stylesheet that failed to preload is no reason to fail the route: its module still loads.
    const message = (event as Event & { payload?: { message?: string } }).payload?.message ?? '';
    if (message.startsWith('Unable to preload CSS')) event.preventDefault();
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
