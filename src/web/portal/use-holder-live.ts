import { useEffect, useRef, useState } from 'react';
import { HolderCodeSchema } from '@/shared/contracts/holder-code.ts';
import {
  createHolderLive,
  documentVisibility,
  type HolderCodeResult,
  type HolderLiveClock,
  type HolderLiveState,
  type HolderLiveVisibility,
  realClock,
} from '@/shared/holder-live.ts';
import { api } from '../lib/api.ts';
import { isApiError } from '../lib/errors.ts';

/** `GET /me/passes/{id}/code` as the timing module reads it: a 404 is gone, a 429 carries Retry-After. */
export async function fetchMyCode(passId: string, signal?: AbortSignal): Promise<HolderCodeResult> {
  try {
    const code = await api.get(
      `/api/v1/me/passes/${encodeURIComponent(passId)}/code`,
      HolderCodeSchema,
      signal ? { signal } : {},
    );
    return { kind: 'code', ...code };
  } catch (e) {
    if (isApiError(e) && e.status === 404) return { kind: 'gone' };
    if (isApiError(e) && e.status === 429)
      return { kind: 'limited', retryAfterMs: e.retryAfter ? e.retryAfter * 1000 : undefined };
    return { kind: 'error' };
  }
}

/** The page is in front and the node is on screen; without IntersectionObserver the node counts as seen. */
function tileVisibility(node: () => Element | null): HolderLiveVisibility & { dispose(): void } {
  let inView = typeof IntersectionObserver === 'undefined';
  const listeners = new Set<() => void>();
  let io: IntersectionObserver | undefined;
  const el = node();
  if (el && typeof IntersectionObserver !== 'undefined') {
    io = new IntersectionObserver((entries) => {
      const next = entries.some((e) => e.isIntersecting);
      if (next === inView) return;
      inView = next;
      for (const fn of listeners) fn();
    });
    io.observe(el);
  }
  return {
    visible: () => inView && documentVisibility.visible(),
    subscribe(fn) {
      listeners.add(fn);
      const off = documentVisibility.subscribe(fn);
      return () => {
        listeners.delete(fn);
        off();
      };
    },
    dispose: () => io?.disconnect(),
  };
}

export interface UseHolderLive {
  state: HolderLiveState;
  retry: () => void;
  /** Attach to the tile's root: only a visible tile polls. */
  ref: (node: Element | null) => void;
}

/** One live code. Polls only while the tile is on screen and the tab is in front (/me shares one bucket). */
export function useHolderLive(
  passId: string,
  opts: { clock?: HolderLiveClock; enabled?: boolean } = {},
): UseHolderLive {
  const { clock = realClock, enabled = true } = opts;
  const [state, setState] = useState<HolderLiveState>({ kind: 'loading' });
  const [node, setNode] = useState<Element | null>(null);
  const live = useRef<ReturnType<typeof createHolderLive> | null>(null);
  useEffect(() => {
    if (!enabled || !node) return;
    const vis = tileVisibility(() => node);
    const abort = new AbortController();
    const l = createHolderLive({
      fetchCode: () => fetchMyCode(passId, abort.signal),
      clock,
      onState: setState,
      visibility: vis,
    });
    live.current = l;
    l.start();
    return () => {
      abort.abort();
      l.stop();
      vis.dispose();
      live.current = null;
    };
  }, [passId, clock, enabled, node]);
  return { state, retry: () => live.current?.retry(), ref: setNode };
}
