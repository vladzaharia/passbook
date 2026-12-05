/**
 * Timing of a holder's live code, shared by the pass link's script and the portal tile. It fetches, shows the
 * code for `validForMs`, refetches at `refreshInMs`, pauses while hidden, honours Retry-After and stops on a
 * gone (404) answer. Time and visibility come in as dependencies, so tests run on a fake clock.
 */
export type HolderCodeResult =
  | { kind: 'code'; svg: string; refreshInMs: number; validForMs: number }
  /** A 429: wait `retryAfterMs` (the Retry-After header) before asking again. */
  | { kind: 'limited'; retryAfterMs?: number | undefined }
  /** The uniform 404: not rolling, or no longer shown. Polling ends. */
  | { kind: 'gone' }
  /** A network or server failure. */
  | { kind: 'error' };

export type HolderLiveState =
  | { kind: 'loading' }
  | { kind: 'live'; svg: string; startedAt: number; validUntil: number }
  | { kind: 'stale' }
  | { kind: 'gone' };

export interface HolderLiveClock {
  now(): number;
  setTimeout(fn: () => void, ms: number): unknown;
  clearTimeout(handle: unknown): void;
}

export interface HolderLiveVisibility {
  visible(): boolean;
  /** Calls back on every change; returns the unsubscribe. */
  subscribe(onChange: () => void): () => void;
}

export interface HolderLiveDeps {
  fetchCode: () => Promise<HolderCodeResult>;
  clock: HolderLiveClock;
  onState: (state: HolderLiveState) => void;
  /** Defaults to the page's own visibility. */
  visibility?: HolderLiveVisibility;
}

/** Retry waits after a failure: doubling from here to the cap. */
export const BACKOFF_FIRST_MS = 5000;
export const BACKOFF_CAP_MS = 60_000;
/** A Retry-After above this is capped: the code would be stale long before. */
const RETRY_AFTER_CAP_MS = 120_000;

export const documentVisibility: HolderLiveVisibility = {
  visible: () => document.visibilityState === 'visible',
  subscribe(onChange) {
    document.addEventListener('visibilitychange', onChange);
    return () => document.removeEventListener('visibilitychange', onChange);
  },
};

export const realClock: HolderLiveClock = {
  now: () => Date.now(),
  setTimeout: (fn, ms) => setTimeout(fn, ms),
  clearTimeout: (h) => clearTimeout(h as ReturnType<typeof setTimeout>),
};

export function createHolderLive(deps: HolderLiveDeps) {
  const { fetchCode, clock, onState } = deps;
  const visibility = deps.visibility ?? documentVisibility;
  let running = false;
  let unsubscribe: (() => void) | undefined;
  let fetchTimer: unknown;
  let staleTimer: unknown;
  let epoch = 0;
  let failures = 0;
  let validUntil = 0;
  let current: HolderLiveState = { kind: 'loading' };

  const emit = (state: HolderLiveState) => {
    current = state;
    onState(state);
  };
  const clearTimers = () => {
    if (fetchTimer !== undefined) clock.clearTimeout(fetchTimer);
    if (staleTimer !== undefined) clock.clearTimeout(staleTimer);
    fetchTimer = undefined;
    staleTimer = undefined;
  };
  const schedule = (ms: number) => {
    if (fetchTimer !== undefined) clock.clearTimeout(fetchTimer);
    fetchTimer = clock.setTimeout(() => void load(), Math.max(0, ms));
  };
  const armStale = () => {
    if (staleTimer !== undefined) clock.clearTimeout(staleTimer);
    staleTimer = clock.setTimeout(goStale, Math.max(0, validUntil - clock.now()));
  };
  function goStale() {
    staleTimer = undefined;
    if (current.kind === 'live') emit({ kind: 'stale' });
  }

  async function load() {
    fetchTimer = undefined;
    if (!running || !visibility.visible()) return;
    const mine = ++epoch;
    let result: HolderCodeResult;
    try {
      result = await fetchCode();
    } catch {
      result = { kind: 'error' };
    }
    if (!running || mine !== epoch) return;
    if (result.kind === 'gone') {
      clearTimers();
      emit({ kind: 'gone' });
      return;
    }
    if (result.kind === 'code') {
      failures = 0;
      const startedAt = clock.now();
      validUntil = startedAt + result.validForMs;
      emit({ kind: 'live', svg: result.svg, startedAt, validUntil });
      armStale();
      schedule(result.refreshInMs);
      return;
    }
    failures += 1;
    const backoff = Math.min(BACKOFF_CAP_MS, BACKOFF_FIRST_MS * 2 ** (failures - 1));
    const wait =
      result.kind === 'limited' && result.retryAfterMs !== undefined
        ? Math.min(RETRY_AFTER_CAP_MS, Math.max(result.retryAfterMs, 1000))
        : backoff;
    schedule(wait);
  }

  function onVisibility() {
    if (!running) return;
    if (!visibility.visible()) {
      // Hidden: no fetch, no timers. The hidden code is not trusted on return.
      clearTimers();
      epoch += 1;
      return;
    }
    if (current.kind === 'live' && clock.now() >= validUntil) emit({ kind: 'stale' });
    void load();
  }

  return {
    start() {
      if (running) return;
      running = true;
      failures = 0;
      emit({ kind: 'loading' });
      unsubscribe = visibility.subscribe(onVisibility);
      if (visibility.visible()) void load();
    },
    stop() {
      running = false;
      epoch += 1;
      clearTimers();
      unsubscribe?.();
      unsubscribe = undefined;
    },
    /** The Retry button: ask now, whatever the backoff says. */
    retry() {
      if (running && visibility.visible()) void load();
    },
  };
}
