/**
 * The holder's live code: when to ask for the next one and what to show while it is late. One
 * implementation for the door view (`/p/live.js`, served as this function's source) and the portal tile.
 * Every time is a duration on the page's own monotonic clock; the server sends durations, never
 * wall-clock values, so a wrong phone clock changes nothing.
 */

export interface LiveReply {
  status: number;
  /** The Retry-After header as received, or null. */
  retryAfter: string | null;
  /** The parsed JSON body of a 200; ignored otherwise. */
  body: unknown;
}

export interface LiveEnv {
  /** One fetch of the code route; rejects when the network fails. */
  request: () => Promise<LiveReply>;
  /** A monotonic clock in ms. */
  now: () => number;
  /** The wall clock in ms; the code's age is the larger of both clocks, so a sleeping phone never shows an expired code. */
  wallNow: () => number;
  random: () => number;
  setTimer: (fn: () => void, ms: number) => unknown;
  clearTimer: (handle: unknown) => void;
  isVisible: () => boolean;
  /** A new drawing to show for `validForMs`. */
  onCode: (svg: string, validForMs: number) => void;
  /** A fetch failed: the cue reads "Reconnecting" while the shown code, if any, stays. */
  onReconnecting: () => void;
  /** The shown code ran out and no new one arrived. */
  onStale: () => void;
  /** The server no longer has a code for this link: reload to show why. Called at most once per pass. */
  onGone: () => void;
  /** Whether this pass already reloaded after a 404, kept per pass across reloads. */
  wasGone: () => boolean;
  markGone: () => void;
  clearGone: () => void;
}

export interface Live {
  start: () => void;
  /** Call when the page's visibility changes. */
  visibilityChanged: () => void;
  stop: () => void;
}

/**
 * Self-contained on purpose: `HOLDER_LIVE_SOURCE` serves this function's text to the browser, so it
 * may name nothing outside itself.
 */
/* istanbul ignore next */
export function createHolderLive(env: LiveEnv): Live {
  const MIN_MS = 5000;
  const BACKOFF_FIRST_MS = 2000;
  const BACKOFF_MAX_MS = 60000;
  const RETRY_AFTER_MAX_MS = 300000;
  let timer: unknown = null;
  let staleTimer: unknown = null;
  let running = false;
  let inflight = false;
  let failures = 0;
  let shownFor = 0;
  let shownAt = 0;
  let shownWall = 0;
  let notBefore = 0;

  const clear = () => {
    if (timer !== null) env.clearTimer(timer);
    timer = null;
  };
  const clearStale = () => {
    if (staleTimer !== null) env.clearTimer(staleTimer);
    staleTimer = null;
  };
  const expire = () => {
    clearStale();
    if (shownFor > 0) {
      shownFor = 0;
      env.onStale();
    }
  };
  const age = () => Math.max(env.now() - shownAt, env.wallNow() - shownWall);
  const schedule = (ms: number) => {
    clear();
    if (!running || !env.isVisible()) return;
    timer = env.setTimer(
      () => {
        timer = null;
        void load();
      },
      Math.max(0, ms),
    );
  };
  const backoff = () => {
    const base = Math.min(BACKOFF_MAX_MS, BACKOFF_FIRST_MS * 2 ** Math.max(0, failures - 1));
    return Math.round(base * (1 + env.random() * 0.25));
  };
  const retryAfterMs = (header: string | null) => {
    const seconds = header !== null && /^\d{1,6}$/.test(header.trim()) ? Number(header) : NaN;
    return Number.isFinite(seconds) ? Math.min(RETRY_AFTER_MAX_MS, seconds * 1000) : 0;
  };

  async function load(): Promise<void> {
    if (!running || !env.isVisible() || inflight) return;
    const wait = notBefore - env.now();
    if (wait > 0) return schedule(wait);
    inflight = true;
    let reply: LiveReply | null = null;
    try {
      reply = await env.request();
    } catch {
      reply = null;
    }
    inflight = false;
    if (!running) return;
    const at = env.now();
    if (reply && reply.status === 404) {
      if (env.wasGone()) {
        clearStale();
        shownFor = 0;
        running = false;
        env.onStale();
        return;
      }
      env.markGone();
      env.onGone();
      return;
    }
    const body = reply && reply.status === 200 ? (reply.body as Record<string, unknown>) : null;
    if (
      body &&
      typeof body.svg === 'string' &&
      typeof body.refreshInMs === 'number' &&
      typeof body.validForMs === 'number' &&
      body.validForMs > 0
    ) {
      failures = 0;
      notBefore = 0;
      env.clearGone();
      shownFor = body.validForMs;
      shownAt = at;
      shownWall = env.wallNow();
      clearStale();
      staleTimer = env.setTimer(expire, body.validForMs);
      env.onCode(body.svg, body.validForMs);
      schedule(Math.max(MIN_MS, body.refreshInMs));
      return;
    }
    failures += 1;
    env.onReconnecting();
    const delay =
      reply && reply.status === 429
        ? Math.max(retryAfterMs(reply.retryAfter), backoff())
        : backoff();
    notBefore = at + delay;
    schedule(delay);
  }

  return {
    start() {
      running = true;
      void load();
    },
    visibilityChanged() {
      if (!running) return;
      if (!env.isVisible()) {
        clear();
        clearStale();
        return;
      }
      if (shownFor > 0 && age() >= shownFor) expire();
      else if (shownFor > 0) {
        clearStale();
        staleTimer = env.setTimer(expire, shownFor - age());
      }
      void load();
    },
    stop() {
      running = false;
      clear();
      clearStale();
    },
  };
}

/** The door view's script (`/p/live.js`): the controller wired to the page's own elements. */
export const HOLDER_LIVE_SOURCE = `(() => {
  const root = document.querySelector('[data-live]');
  if (!root) return;
  const img = root.querySelector('[data-live-img]');
  const note = root.querySelector('[data-live-note]');
  const label = root.querySelector('[data-live-label]');
  const url = location.pathname.replace(/\\/barcode$/, '/code');
  const status = root.querySelector('[data-live-status]');
  const word = () => {
    const n = root.getAttribute('data-net') || root.getAttribute('data-state');
    const t = root.getAttribute('data-text-' + n) || '';
    if (label) label.textContent = t;
    if (status) status.textContent = t;
  };
  const state = (s) => {
    root.setAttribute('data-state', s);
    root.removeAttribute('data-net');
    if (navigator.onLine === false && s === 'stale') root.setAttribute('data-net', 'offline');
    word();
    if (note) note.textContent = root.getAttribute('data-note-' + s) || '';
  };
  let gone = false;
  const live = (${createHolderLive.toString()})({
    request: async () => {
      const res = await fetch(url, {
        cache: 'no-store',
        credentials: url.startsWith('/api/') ? 'same-origin' : 'omit',
        redirect: 'error',
      });
      return {
        status: res.status,
        retryAfter: res.headers.get('retry-after'),
        body: res.status === 200 ? await res.json() : null,
      };
    },
    now: () => performance.now(),
    wallNow: () => Date.now(),
    random: () => Math.random(),
    setTimer: (fn, ms) => setTimeout(fn, ms),
    clearTimer: (h) => clearTimeout(h),
    isVisible: () => document.visibilityState === 'visible',
    onCode: (svg) => {
      img.src = 'data:image/svg+xml;base64,' + btoa(svg);
      img.hidden = false;
      state('live');
    },
    onReconnecting: () => {
      const net = navigator.onLine === false ? 'offline' : 'reconnecting';
      root.setAttribute('data-net', net);
      word();
    },
    wasGone: () => {
      if (gone) return true;
      try {
        return sessionStorage.getItem('live-gone:' + url) === '1';
      } catch {
        return false;
      }
    },
    markGone: () => {
      gone = true;
      try {
        sessionStorage.setItem('live-gone:' + url, '1');
      } catch {}
    },
    clearGone: () => {
      gone = false;
      try {
        sessionStorage.removeItem('live-gone:' + url);
      } catch {}
    },
    onStale: () => {
      img.hidden = !img.getAttribute('src');
      state('stale');
    },
    onGone: () => location.reload(),
  });
  const net = () => {
    if (root.getAttribute('data-state') === 'waiting') return;
    if (navigator.onLine === false) root.setAttribute('data-net', 'offline');
    else if (root.getAttribute('data-net') === 'offline') root.removeAttribute('data-net');
    word();
  };
  addEventListener('offline', net);
  addEventListener('online', net);
  document.addEventListener('visibilitychange', live.visibilityChanged);
  addEventListener('pageshow', live.visibilityChanged);
  addEventListener('online', live.visibilityChanged);
  live.start();
})();
`;
