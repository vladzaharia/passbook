import { afterEach, describe, expect, it, vi } from 'vitest';
import { createHolderLive, HOLDER_LIVE_SOURCE, type LiveReply } from './holder-live.ts';

/** A manual clock: nothing here reads the wall clock or waits on a real timer. */
function harness(replies: Array<LiveReply | Error>, opts: { gone?: boolean } = {}) {
  let t = 0;
  let nextId = 1;
  const timers = new Map<number, { at: number; fn: () => void }>();
  const events: string[] = [];
  const calls: number[] = [];
  let visible = true;
  let wallSkew = 0;
  let gone = opts.gone ?? false;
  const queue = [...replies];
  const env = {
    request: async () => {
      calls.push(t);
      const next = queue.shift();
      if (!next) throw new Error('no reply');
      if (next instanceof Error) throw next;
      return next;
    },
    now: () => t,
    wallNow: () => 1_000_000 + t + wallSkew,
    random: () => 0,
    setTimer: (fn: () => void, ms: number) => {
      const id = nextId++;
      timers.set(id, { at: t + ms, fn });
      return id;
    },
    clearTimer: (h: unknown) => {
      timers.delete(h as number);
    },
    isVisible: () => visible,
    onCode: (svg: string, valid: number) => events.push(`code ${svg} ${valid}`),
    onStale: () => events.push('stale'),
    onGone: () => events.push('gone'),
    onReconnecting: () => events.push('reconnecting'),
    wasGone: () => gone,
    markGone: () => {
      gone = true;
    },
    clearGone: () => {
      gone = false;
    },
  };
  const live = createHolderLive(env);
  const flush = async () => {
    for (let i = 0; i < 5; i++) await Promise.resolve();
  };
  /** Moves the clock, firing due timers in order. */
  const advance = async (ms: number) => {
    const end = t + ms;
    for (;;) {
      const due = [...timers.entries()]
        .filter(([, v]) => v.at <= end)
        .sort((a, b) => a[1].at - b[1].at)[0];
      if (!due) break;
      timers.delete(due[0]);
      t = due[1].at;
      due[1].fn();
      await flush();
    }
    t = end;
  };
  return {
    live,
    events,
    calls,
    advance,
    flush,
    skewWall: (ms: number) => {
      wallSkew += ms;
    },
    setVisible: (v: boolean) => {
      visible = v;
      live.visibilityChanged();
    },
    timers,
  };
}
const ok = (svg = 'S', refreshInMs = 60_000, validForMs = 165_000): LiveReply => ({
  status: 200,
  retryAfter: null,
  body: { svg, refreshInMs, validForMs },
});
const status = (code: number, retryAfter: string | null = null): LiveReply => ({
  status: code,
  retryAfter,
  body: null,
});

describe('the live code timing', () => {
  it('shows the first code, then asks again after refreshInMs', async () => {
    const h = harness([ok('A'), ok('B')]);
    h.live.start();
    await h.flush();
    expect(h.events).toEqual(['code A 165000']);
    await h.advance(59_999);
    expect(h.calls).toEqual([0]);
    await h.advance(1);
    expect(h.calls).toEqual([0, 60_000]);
    expect(h.events).toEqual(['code A 165000', 'code B 165000']);
  });

  it('never asks faster than the floor, however small the server says', async () => {
    const h = harness([ok('A', 0), ok('B', 0)]);
    h.live.start();
    await h.flush();
    await h.advance(4999);
    expect(h.calls).toEqual([0]);
    await h.advance(1);
    expect(h.calls).toEqual([0, 5000]);
  });

  it('goes stale once validForMs passes with no new code', async () => {
    const h = harness([ok('A', 60_000, 100_000), new Error('offline'), new Error('offline')]);
    h.live.start();
    await h.flush();
    await h.advance(99_999);
    expect(h.events.filter((e) => e !== 'reconnecting')).toEqual(['code A 100000']);
    await h.advance(1);
    expect(h.events.filter((e) => e !== 'reconnecting')).toEqual(['code A 100000', 'stale']);
    await h.advance(500_000);
    expect(h.events.filter((e) => e === 'stale')).toHaveLength(1);
  });

  it('backs off 2 s, 4 s, 8 s after failures and resets on success', async () => {
    const h = harness([status(500), status(503), new Error('x'), ok('A')]);
    h.live.start();
    await h.flush();
    await h.advance(2000);
    await h.advance(4000);
    await h.advance(8000);
    expect(h.calls).toEqual([0, 2000, 6000, 14_000]);
    expect(h.events.filter((e) => e !== 'reconnecting')).toEqual(['code A 165000']);
  });

  it('caps the backoff at a minute', async () => {
    const h = harness(Array.from({ length: 9 }, () => status(500)));
    h.live.start();
    await h.flush();
    await h.advance(1_000_000);
    const gaps = h.calls.slice(1).map((c, i) => c - (h.calls[i] ?? 0));
    expect(Math.max(...gaps)).toBe(60_000);
  });

  it('honours Retry-After on 429 when it is longer than the backoff', async () => {
    const h = harness([status(429, '90'), ok('A')]);
    h.live.start();
    await h.flush();
    await h.advance(89_999);
    expect(h.calls).toEqual([0]);
    await h.advance(1);
    expect(h.calls).toEqual([0, 90_000]);
  });

  it('uses the backoff when Retry-After is missing, a date or absurd', async () => {
    const h = harness([status(429), status(429, 'Wed, 21 Oct 2026 07:28:00 GMT'), ok('A')]);
    h.live.start();
    await h.flush();
    await h.advance(2000);
    await h.advance(4000);
    expect(h.calls).toEqual([0, 2000, 6000]);
    const big = harness([status(429, '99999')]);
    big.live.start();
    await big.flush();
    const [timer] = [...big.timers.values()];
    expect(timer?.at).toBe(300_000);
  });

  it('reloads on 404 and stops asking', async () => {
    const h = harness([status(404), ok('A')]);
    h.live.start();
    await h.flush();
    expect(h.events).toEqual(['gone']);
    await h.advance(600_000);
    expect(h.calls).toEqual([0]);
  });

  it('reloads only once per pass: a second 404 shows the stale state', async () => {
    const h = harness([status(404), status(404)]);
    h.live.start();
    await h.flush();
    expect(h.events).toEqual(['gone']);
    const second = harness([status(404), ok('A')], { gone: true });
    second.live.start();
    await second.flush();
    expect(second.events).toEqual(['stale']);
    await second.advance(600_000);
    expect(second.calls).toEqual([0]);
  });

  it('a failed fetch switches the cue to reconnecting', async () => {
    const h = harness([ok('A'), new Error('offline')]);
    h.live.start();
    await h.flush();
    await h.advance(60_000);
    expect(h.events).toEqual(['code A 165000', 'reconnecting']);
  });

  it('counts the code age on the wall clock too, so a sleeping phone shows no expired code', async () => {
    const h = harness([ok('A', 60_000, 100_000), new Error('offline')]);
    h.live.start();
    await h.flush();
    h.skewWall(200_000);
    h.setVisible(true);
    await h.flush();
    expect(h.events).toContain('stale');
  });

  it('stops asking while hidden and refetches at once when visible again', async () => {
    const h = harness([ok('A'), ok('B')]);
    h.live.start();
    await h.flush();
    h.setVisible(false);
    await h.advance(600_000);
    expect(h.calls).toEqual([0]);
    h.setVisible(true);
    await h.flush();
    expect(h.calls).toEqual([0, 600_000]);
    expect(h.events).toEqual(['code A 165000', 'stale', 'code B 165000']);
  });

  it('keeps a valid code when the page returns before it ran out', async () => {
    const h = harness([ok('A'), ok('B')]);
    h.live.start();
    await h.flush();
    h.setVisible(false);
    await h.advance(30_000);
    h.setVisible(true);
    await h.flush();
    expect(h.events).toEqual(['code A 165000', 'code B 165000']);
  });

  it('waits out a 429 backoff across a hide and show', async () => {
    const h = harness([status(429, '60'), ok('A')]);
    h.live.start();
    await h.flush();
    h.setVisible(false);
    await h.advance(10_000);
    h.setVisible(true);
    await h.flush();
    expect(h.calls).toEqual([0]);
    await h.advance(50_000);
    expect(h.calls).toEqual([0, 60_000]);
  });

  it('treats a malformed 200 as a failure', async () => {
    const h = harness([{ status: 200, retryAfter: null, body: { svg: 1 } }, ok('A')]);
    h.live.start();
    await h.flush();
    await h.advance(2000);
    expect(h.events.filter((e) => e !== 'reconnecting')).toEqual(['code A 165000']);
  });

  it('does nothing after stop', async () => {
    const h = harness([ok('A'), ok('B')]);
    h.live.start();
    await h.flush();
    h.live.stop();
    await h.advance(1_000_000);
    expect(h.calls).toEqual([0]);
    expect(h.events).toEqual(['code A 165000']);
  });
});

describe('the /p/live.js script', () => {
  it('is one expression that names nothing outside itself', () => {
    expect(HOLDER_LIVE_SOURCE).not.toMatch(/\b(import|require|cov_)\b/);
    expect(() => new Function('document', 'location', HOLDER_LIVE_SOURCE)).not.toThrow();
  });

  it('does nothing on a page with no live slot', () => {
    const document = { querySelector: () => null, addEventListener: () => {} };
    expect(() =>
      new Function('document', 'location', HOLDER_LIVE_SOURCE)(document, {
        pathname: '/p/x/barcode',
      }),
    ).not.toThrow();
  });

  it('fetches the sibling code route and draws it as an image', async () => {
    const attrs = new Map<string, string>();
    const img = {
      hidden: true,
      src: '',
      removeAttribute: (k: string) => {
        if (k === 'src') img.src = '';
      },
    };
    const note = { textContent: '' };
    const label = { textContent: '' };
    const root = {
      setAttribute: (k: string, v: string) => attrs.set(k, v),
      removeAttribute: (k: string) => attrs.delete(k),
      getAttribute: (k: string) =>
        attrs.get(k) ??
        ({ 'data-text-live': 'LiveCode', 'data-note-live': '' } as Record<string, string>)[k] ??
        null,
      querySelector: (s: string) =>
        ({
          '[data-live-img]': img,
          '[data-live-note]': note,
          '[data-live-label]': label,
        })[s] ?? null,
    };
    const urls: string[] = [];
    const fetchStub = async (u: string) => {
      urls.push(u);
      return {
        status: 200,
        headers: { get: () => null },
        json: async () => ({ svg: '<svg/>', refreshInMs: 60_000, validForMs: 165_000 }),
      };
    };
    new Function(
      'document',
      'location',
      'fetch',
      'performance',
      'setTimeout',
      'clearTimeout',
      'btoa',
      'addEventListener',
      HOLDER_LIVE_SOURCE,
    )(
      {
        querySelector: (s: string) => (s === '[data-live]' ? root : null),
        addEventListener: () => {},
        visibilityState: 'visible',
      },
      { pathname: '/b/tok/id/barcode', reload: () => {} },
      fetchStub,
      { now: () => 0 },
      () => 0,
      () => {},
      btoa,
      () => {},
    );
    for (let i = 0; i < 10; i++) await Promise.resolve();
    expect(urls).toEqual(['/b/tok/id/code']);
    expect(img.hidden).toBe(false);
    expect(img.src).toBe(`data:image/svg+xml;base64,${btoa('<svg/>')}`);
    expect(attrs.get('data-state')).toBe('live');
    expect(label.textContent).toBe('LiveCode');
    expect(attrs.has('data-net')).toBe(false);
  });
});

describe('the /p/live.js script in a page', () => {
  afterEach(() => vi.unstubAllGlobals());

  function runScript(
    pathname: string,
    status: number,
    storage?: unknown,
    body: unknown = {},
    onLine = true,
  ) {
    const nav = { onLine };
    vi.stubGlobal('navigator', nav);
    const attrs = new Map<string, string>([
      ['data-state', 'waiting'],
      ['data-text-live', 'LiveCode'],
      ['data-text-stale', 'Code expired'],
      ['data-text-reconnecting', 'Reconnecting'],
      ['data-text-offline', 'Offline'],
    ]);
    const img = { hidden: true, src: '', getAttribute: () => null, removeAttribute: () => {} };
    const label = { textContent: '' };
    const statusEl = { textContent: '' };
    const note = { textContent: '' };
    const nodes: Record<string, unknown> = {
      '[data-live-img]': img,
      '[data-live-note]': note,
      '[data-live-label]': label,
      '[data-live-status]': statusEl,
    };
    const root = {
      setAttribute: (k: string, v: string) => attrs.set(k, v),
      removeAttribute: (k: string) => attrs.delete(k),
      getAttribute: (k: string) => attrs.get(k) ?? null,
      querySelector: (q: string) => nodes[q] ?? null,
    };
    const calls: Array<{ url: string; credentials: string }> = [];
    const listeners: Record<string, () => void> = {};
    const handlers: Record<string, Array<() => void>> = {};
    const win = new Proxy({} as Record<string, () => void>, {
      get: (_t, n: string) => () => {
        for (const fn of handlers[n] ?? []) fn();
      },
    });
    const reload = vi.fn();
    const fetchStub = async (url: string, init: { credentials: string }) => {
      calls.push({ url, credentials: init.credentials });
      return { status, headers: { get: () => null }, json: async () => body };
    };
    new Function(
      'document',
      'location',
      'fetch',
      'performance',
      'setTimeout',
      'clearTimeout',
      'btoa',
      'addEventListener',
      'sessionStorage',
      HOLDER_LIVE_SOURCE,
    )(
      {
        querySelector: (q: string) => (q === '[data-live]' ? root : null),
        addEventListener: (n: string, fn: () => void) => {
          listeners[n] = fn;
        },
        visibilityState: 'visible',
      },
      { pathname, reload },
      fetchStub,
      { now: () => 0 },
      () => 0,
      () => {},
      btoa,
      (n: string, fn: () => void) => {
        const list = handlers[n] ?? [];
        list.push(fn);
        handlers[n] = list;
      },
      storage,
    );
    return {
      calls,
      reload,
      listeners,
      win,
      attrs,
      label,
      statusEl,
      setOnLine: (v: boolean) => {
        nav.onLine = v;
      },
    };
  }
  const settle = async () => {
    for (let i = 0; i < 10; i++) await Promise.resolve();
  };

  it('sends same-origin credentials to an /api/ path and omits them on a public link', async () => {
    const api = runScript('/api/v1/me/passes/p1/barcode', 200);
    const pub = runScript('/p/tok/barcode', 200);
    await settle();
    expect(api.calls).toEqual([{ url: '/api/v1/me/passes/p1/code', credentials: 'same-origin' }]);
    expect(pub.calls).toEqual([{ url: '/p/tok/code', credentials: 'omit' }]);
  });

  it('marks a failed fetch as reconnecting on the page', async () => {
    const page = runScript('/p/tok/barcode', 500);
    await settle();
    expect(page.calls).toHaveLength(1);
    expect(page.reload).not.toHaveBeenCalled();
    expect(page.attrs.get('data-net')).toBe('reconnecting');
    expect(page.label.textContent).toBe('Reconnecting');
    expect(page.statusEl.textContent).toBe('Reconnecting');
  });

  it('marks a failed fetch as offline when the browser is', async () => {
    const page = runScript('/p/tok/barcode', 500, undefined, {}, false);
    await settle();
    expect(page.attrs.get('data-net')).toBe('offline');
    expect(page.statusEl.textContent).toBe('Offline');
  });

  const code = { svg: '<svg/>', refreshInMs: 60_000, validForMs: 165_000 };

  it('the offline and online events set and clear data-net on a live code', async () => {
    const page = runScript('/p/tok/barcode', 200, undefined, code);
    await settle();
    expect(page.attrs.get('data-state')).toBe('live');
    expect(page.attrs.has('data-net')).toBe(false);
    page.setOnLine(false);
    page.win.offline?.();
    expect(page.attrs.get('data-net')).toBe('offline');
    expect(page.label.textContent).toBe('Offline');
    expect(page.statusEl.textContent).toBe('Offline');
    page.setOnLine(true);
    page.win.online?.();
    expect(page.attrs.has('data-net')).toBe(false);
    expect(page.label.textContent).toBe('LiveCode');
    expect(page.statusEl.textContent).toBe('LiveCode');
  });

  it('an expired code says Offline while the browser is offline, Code expired once back', async () => {
    const page = runScript('/p/tok/barcode', 200, undefined, code);
    await settle();
    page.setOnLine(false);
    page.attrs.set('data-state', 'stale');
    page.win.offline?.();
    expect(page.attrs.get('data-net')).toBe('offline');
    expect(page.label.textContent).toBe('Offline');
    page.setOnLine(true);
    page.win.online?.();
    expect(page.attrs.has('data-net')).toBe(false);
    expect(page.label.textContent).toBe('Code expired');
  });

  it('reloads once on a 404 even when sessionStorage is unavailable', async () => {
    for (const storage of [undefined, null]) {
      const page = runScript('/p/tok/barcode', 404, storage);
      await settle();
      expect(page.reload).toHaveBeenCalledTimes(1);
      page.listeners.visibilitychange?.();
      await settle();
      expect(page.reload).toHaveBeenCalledTimes(1);
    }
  });
});
