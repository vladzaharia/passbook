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
  random: () => number;
  setTimer: (fn: () => void, ms: number) => unknown;
  clearTimer: (handle: unknown) => void;
  isVisible: () => boolean;
  /** A new drawing to show for `validForMs`. */
  onCode: (svg: string, validForMs: number) => void;
  /** The shown code ran out and no new one arrived. */
  onStale: () => void;
  /** The server no longer has a code for this link: reload to show why. */
  onGone: () => void;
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
  let shownUntil = 0;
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
    if (shownUntil > 0) {
      shownUntil = 0;
      env.onStale();
    }
  };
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
      shownUntil = at + body.validForMs;
      clearStale();
      staleTimer = env.setTimer(expire, body.validForMs);
      env.onCode(body.svg, body.validForMs);
      schedule(Math.max(MIN_MS, body.refreshInMs));
      return;
    }
    failures += 1;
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
      if (shownUntil > 0 && env.now() >= shownUntil) expire();
      else if (shownUntil > 0) {
        clearStale();
        staleTimer = env.setTimer(expire, shownUntil - env.now());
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
  const state = (s) => {
    root.setAttribute('data-state', s);
    if (label) label.textContent = root.getAttribute('data-text-' + s) || '';
    if (note) note.textContent = root.getAttribute('data-note-' + s) || '';
  };
  const live = (${createHolderLive.toString()})({
    request: async () => {
      const res = await fetch(url, { cache: 'no-store', credentials: 'omit', redirect: 'error' });
      return {
        status: res.status,
        retryAfter: res.headers.get('retry-after'),
        body: res.status === 200 ? await res.json() : null,
      };
    },
    now: () => performance.now(),
    random: () => Math.random(),
    setTimer: (fn, ms) => setTimeout(fn, ms),
    clearTimer: (h) => clearTimeout(h),
    isVisible: () => document.visibilityState === 'visible',
    onCode: (svg) => {
      img.src = 'data:image/svg+xml;base64,' + btoa(svg);
      img.hidden = false;
      state('live');
    },
    onStale: () => {
      img.hidden = true;
      img.removeAttribute('src');
      state('stale');
    },
    onGone: () => location.reload(),
  });
  document.addEventListener('visibilitychange', live.visibilityChanged);
  addEventListener('pageshow', live.visibilityChanged);
  addEventListener('online', live.visibilityChanged);
  live.start();
})();
`;
