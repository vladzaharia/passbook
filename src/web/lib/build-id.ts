import { useSyncExternalStore } from 'react';

/** The header the Worker puts on every response, and the meta tag it injects into the page. */
export const BUILD_HEADER = 'x-passbook-build';

const listeners = new Set<() => void>();
let stale = false;

export function pageBuildId(doc: Document = document): string {
  return doc.querySelector('meta[name="passbook-build"]')?.getAttribute('content') ?? '';
}

/** A response from a different build than the running page: a deploy happened since it loaded. Empty ids (dev) never differ. */
export function noteServerBuild(header: string | null, doc: Document = document): void {
  if (stale || !header) return;
  const running = pageBuildId(doc);
  if (!running || header === running) return;
  stale = true;
  for (const l of listeners) l();
}

const subscribe = (l: () => void) => {
  listeners.add(l);
  return () => listeners.delete(l);
};

/** True once any response named a newer build than the page runs. */
export function useStaleBuild(): boolean {
  return useSyncExternalStore(
    subscribe,
    () => stale,
    () => false,
  );
}

/** Tests only. */
export function resetStaleBuild(): void {
  stale = false;
}
