import { useCallback, useEffect, useRef, useState } from 'react';
import { HolderCodeSchema } from '@/shared/contracts/holder-code.ts';
import { createHolderLive, type LiveReply } from '@/shared/holder-live.ts';

export interface TileClock {
  now(): number;
  setTimer(fn: () => void, ms: number): unknown;
  clearTimer(handle: unknown): void;
}

export const realClock: TileClock = {
  now: () => performance.now(),
  setTimer: (fn, ms) => setTimeout(fn, ms),
  clearTimer: (h) => clearTimeout(h as ReturnType<typeof setTimeout>),
};

export type TileState =
  | { kind: 'loading' }
  | {
      kind: 'live';
      svg: string;
      /** When the next code is due: the countdown runs to here, not to the end of the code's validity. */
      startedAt: number;
      validUntil: number;
      reconnecting: boolean;
    }
  | { kind: 'stale' };

/** `GET /me/passes/{id}/code`, same-origin cookies; the timing module reads status and Retry-After. */
async function request(
  passId: string,
  signal: AbortSignal,
  seen: (refreshInMs: number) => void,
): Promise<LiveReply> {
  const res = await fetch(`/api/v1/me/passes/${encodeURIComponent(passId)}/code`, {
    cache: 'no-store',
    credentials: 'same-origin',
    redirect: 'error',
    signal,
  });
  let body: unknown = null;
  if (res.status === 200) {
    const parsed = HolderCodeSchema.safeParse(await res.json());
    body = parsed.success ? parsed.data : null;
    if (parsed.success) seen(parsed.data.refreshInMs);
  }
  return { status: res.status, retryAfter: res.headers.get('retry-after'), body };
}

const goneKey = (passId: string) => `live-gone:${passId}`;
const store = {
  get: (k: string) => {
    try {
      return sessionStorage.getItem(k) === '1';
    } catch {
      return false;
    }
  },
  set: (k: string) => {
    try {
      sessionStorage.setItem(k, '1');
    } catch {}
  },
  clear: (k: string) => {
    try {
      sessionStorage.removeItem(k);
    } catch {}
  },
};

export interface UseHolderLive {
  state: TileState;
  retry: () => void;
  /** Attach to the tile's root: only a visible tile polls. */
  ref: (node: Element | null) => void;
}

/** One live code through the shared timing module. Polls only while the tile is on screen and the tab is in front. */
export function useHolderLive(
  passId: string,
  opts: { clock?: TileClock; enabled?: boolean; intervalS?: number } = {},
): UseHolderLive {
  const { clock = realClock, enabled = true, intervalS } = opts;
  const [state, setState] = useState<TileState>({ kind: 'loading' });
  const [node, setNode] = useState<Element | null>(null);
  const live = useRef<ReturnType<typeof createHolderLive> | null>(null);
  useEffect(() => {
    if (!enabled || !node) return;
    const abort = new AbortController();
    let inView = typeof IntersectionObserver === 'undefined';
    const key = goneKey(passId);
    let gone = false;
    let refreshInMs: number | undefined;
    const l = createHolderLive({
      request: () =>
        request(passId, abort.signal, (ms) => {
          refreshInMs = intervalS ? Math.min(ms, intervalS * 1000) : ms;
        }),
      now: () => clock.now(),
      wallNow: () => (clock === realClock ? Date.now() : clock.now()),
      random: () => Math.random(),
      setTimer: (fn, ms) => clock.setTimer(fn, ms),
      clearTimer: (h) => clock.clearTimer(h),
      isVisible: () => inView && document.visibilityState === 'visible',
      onCode: (svg, validForMs) => {
        const at = clock.now();
        setState({
          kind: 'live',
          svg,
          startedAt: at,
          validUntil: at + Math.min(refreshInMs ?? validForMs, validForMs),
          reconnecting: false,
        });
      },
      onReconnecting: () => setState((s) => (s.kind === 'live' ? { ...s, reconnecting: true } : s)),
      onStale: () => setState({ kind: 'stale' }),
      onGone: () => location.reload(),
      wasGone: () => gone || store.get(key),
      markGone: () => {
        gone = true;
        store.set(key);
      },
      clearGone: () => {
        gone = false;
        store.clear(key);
      },
    });
    live.current = l;
    const changed = () => l.visibilityChanged();
    const io =
      typeof IntersectionObserver === 'undefined'
        ? undefined
        : new IntersectionObserver((entries) => {
            const next = entries.some((e) => e.isIntersecting);
            if (next === inView) return;
            inView = next;
            changed();
          });
    io?.observe(node);
    document.addEventListener('visibilitychange', changed);
    addEventListener('pageshow', changed);
    addEventListener('online', changed);
    l.start();
    return () => {
      abort.abort();
      l.stop();
      io?.disconnect();
      document.removeEventListener('visibilitychange', changed);
      removeEventListener('pageshow', changed);
      removeEventListener('online', changed);
      live.current = null;
    };
  }, [passId, clock, enabled, node, intervalS]);
  const retry = useCallback(() => {
    setState({ kind: 'loading' });
    live.current?.start();
  }, []);
  return { state, retry, ref: setNode };
}
