import { useEffect, useRef } from 'react';

/** The request id of a `/scan?help=<id>` launch, or null. */
export function helpIdOfSearch(search: string): string | null {
  const id = new URLSearchParams(search).get('help');
  return id && /^[\w-]{1,64}$/.test(id) ? id : null;
}

/**
 * Calls `open` with the help request a notification points at: the launch URL (`?help=`, then
 * stripped) and the service worker's `scan-help-open` message for an already open window.
 */
export function useHelpDeepLink(open: (id: string) => void): void {
  const handler = useRef(open);
  handler.current = open;
  useEffect(() => {
    const first = helpIdOfSearch(window.location.search);
    if (first) {
      const next = new URL(window.location.href);
      next.searchParams.delete('help');
      window.history.replaceState(window.history.state, '', next);
      handler.current(first);
    }
    const sw = navigator.serviceWorker;
    if (!sw) return;
    const onMessage = (e: MessageEvent) => {
      const d = e.data as { type?: unknown; id?: unknown } | null;
      if (
        d?.type === 'scan-help-open' &&
        typeof d.id === 'string' &&
        helpIdOfSearch(`help=${d.id}`)
      )
        handler.current(d.id);
    };
    sw.addEventListener('message', onMessage);
    return () => sw.removeEventListener('message', onMessage);
  }, []);
}
