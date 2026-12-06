/**
 * A deploy replaces hashed chunks; reload once to pick up the new shell. Offline, a reload would
 * lose the shell: the route shows the offline card instead (RouteError).
 * Shared by the SPA and /scan. Never `preventDefault()` a failed module: Vite then resolves the
 * import to `undefined` and the router's lazy component throws `undefined[exportName ?? 'default']`.
 */
let reloaded = false;
let quiet = 0;

/** True when this page load is the one chunk-reload just made: a chunk that fails now is not fixed by a reload. */
export function hasReloadedForChunk(): boolean {
  return reloaded;
}

/** Runs a speculative import (idle prefetch): its failure never reloads the page. */
export async function quietly<T>(fn: () => Promise<T>): Promise<T> {
  quiet++;
  try {
    return await fn();
  } finally {
    quiet--;
  }
}

export function installChunkReload(): void {
  try {
    reloaded = sessionStorage.getItem('chunk-reload') !== null;
  } catch {
    reloaded = false;
  }
  window.addEventListener('vite:preloadError', (event) => {
    // A stylesheet that failed to preload is no reason to fail the route: its module still loads.
    const message = (event as Event & { payload?: { message?: string } }).payload?.message ?? '';
    if (message.startsWith('Unable to preload CSS')) event.preventDefault();
    if (quiet > 0 || !navigator.onLine) return;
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
